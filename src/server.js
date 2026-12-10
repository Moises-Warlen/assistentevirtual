import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { URL } from 'node:url';
import { RepositorioAssistente } from './storage.js';
import {
  conversarComAssistente,
  gerarBriefingDia,
  processarEscutaAmbiente,
} from './brain.js';
import { VOZES_NEURAIS_PTBR, sintetizarVozNatural } from './tts.js';
import { GerenciadorPush } from './push.js';
import { ClienteGoogleWorkspace } from './google.js';
import { enviarNotificacaoWhatsApp, formatarLembreteWhatsApp } from './whatsappNotify.js';

const MAX_BODY_BYTES = 12 * 1024 * 1024;

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.wav': 'audio/wav',
  '.mp3': 'audio/mpeg',
};

const INTERFACES_VIRTUAIS_RE = /vethernet|hyper-v|wsl|virtualbox|vmware|docker|tailscale|zerotier|bluetooth|loopback|npcap/i;

export function obterIpsLocais() {
  const redes = os.networkInterfaces();
  const candidatos = [];

  for (const [nomeInterface, lista] of Object.entries(redes)) {
    if (!Array.isArray(lista)) continue;
    const ehVirtual = INTERFACES_VIRTUAIS_RE.test(nomeInterface);

    for (const info of lista) {
      if (info.family !== 'IPv4' || info.internal) continue;
      const ip = info.address;
      let prioridade = 0;

      if (!ehVirtual) prioridade += 100;
      if (/wi-?fi|wlan/i.test(nomeInterface)) prioridade += 40;
      else if (/ethernet/i.test(nomeInterface)) prioridade += 25;

      if (ip.startsWith('192.168.')) prioridade += 30;
      else if (ip.startsWith('10.')) prioridade += 20;

      candidatos.push({ ip, ehVirtual, prioridade });
    }
  }

  candidatos.sort((a, b) => b.prioridade - a.prioridade);
  const fisicos = candidatos.filter((c) => !c.ehVirtual).map((c) => c.ip);
  return fisicos.length > 0 ? fisicos : candidatos.map((c) => c.ip);
}

function enviarJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function lerJsonBody(req) {
  return new Promise((resolve, reject) => {
    let tamanho = 0;
    const chunks = [];

    req.on('data', (chunk) => {
      tamanho += chunk.length;
      if (tamanho > MAX_BODY_BYTES) {
        reject(Object.assign(new Error('Payload muito grande.'), { statusCode: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });

    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try {
        const raw = Buffer.concat(chunks).toString('utf8');
        resolve(raw.trim() ? JSON.parse(raw) : {});
      } catch {
        reject(Object.assign(new Error('JSON inválido no corpo da requisição.'), { statusCode: 400 }));
      }
    });

    req.on('error', reject);
  });
}

function validarAutorizacao(req, urlObj, tokenEsperado) {
  if (!tokenEsperado) return true;
  const headerAuth = String(req.headers.authorization || '');
  const bearer = headerAuth.startsWith('Bearer ') ? headerAuth.slice(7).trim() : '';
  const headerToken = String(req.headers['x-assistente-token'] || '').trim();
  const queryToken = String(urlObj.searchParams.get('token') || '').trim();
  return bearer === tokenEsperado || headerToken === tokenEsperado || queryToken === tokenEsperado;
}

export function criarServidorAssistente({
  repo = new RepositorioAssistente(),
  pastaWeb = path.resolve('public'),
  clienteGemini = null,
  sintetizadorVoz = sintetizarVozNatural,
  gerenciadorPush = null,
  googleCliente = null,
  pesquisadorWeb = undefined,
  token = (process.env.ASSISTENTE_TOKEN || '').trim(),
  intervaloSchedulerMs = 15000,
} = {}) {
  const pushMgr = gerenciadorPush || new GerenciadorPush(repo.pastaDados);
  const google = googleCliente || new ClienteGoogleWorkspace(repo.pastaDados);
  const clientesSse = new Set();

  function broadcastSse(evento, dados) {
    const payload = `event: ${evento}\ndata: ${JSON.stringify(dados)}\n\n`;
    for (const res of clientesSse) {
      try {
        res.write(payload);
      } catch {
        clientesSse.delete(res);
      }
    }
  }

  function montarPayloadLembrete(lembrete) {
    const textoFalado = `Ei, lembrete pra você: ${lembrete.titulo}.${lembrete.observacao ? ` ${lembrete.observacao}.` : ''}`;
    return {
      lembrete,
      fala: textoFalado,
      expressao: 'alerta',
    };
  }

  function verificarLembretesVencidos(agora = new Date()) {
    const disparados = repo.coletarLembretesParaDisparar(agora);
    if (disparados.length > 0) {
      for (const lembrete of disparados) {
        broadcastSse('lembrete_disparado', montarPayloadLembrete(lembrete));
        pushMgr.enviarAlertaLembrete(lembrete).catch(() => {});
        enviarNotificacaoWhatsApp({
          repo,
          texto: formatarLembreteWhatsApp(lembrete, repo.config.nomeAssistente),
        }).catch(() => {});
      }
      broadcastSse('estado_atualizado', repo.obterSnapshotEstado());
    }
    return disparados;
  }

  const timerScheduler =
    intervaloSchedulerMs > 0
      ? setInterval(() => {
          try {
            verificarLembretesVencidos(new Date());
          } catch (erro) {
            console.error('⚠️  Erro no agendador de lembretes:', erro.message);
          }
        }, intervaloSchedulerMs)
      : null;

  const timerPing =
    intervaloSchedulerMs > 0
      ? setInterval(() => {
          for (const res of clientesSse) {
            try {
              res.write(': ping\n\n');
            } catch {
              clientesSse.delete(res);
            }
          }
        }, 25000)
      : null;

  function servirArquivoEstatico(req, res, pathname) {
    const relativo = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
    const normalizado = path.normalize(relativo).replace(/^(\.\.(\/|\\|$))+/, '');
    const caminhoFinal = path.join(pastaWeb, normalizado);

    if (!caminhoFinal.startsWith(path.resolve(pastaWeb))) {
      res.writeHead(403);
      res.end('Acesso negado');
      return;
    }

    if (!fs.existsSync(caminhoFinal) || !fs.statSync(caminhoFinal).isFile()) {
      const fallback = path.join(pastaWeb, 'index.html');
      if (!path.extname(normalizado) && fs.existsSync(fallback)) {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' });
        fs.createReadStream(fallback).pipe(res);
        return;
      }
      res.writeHead(404);
      res.end('Não encontrado');
      return;
    }

    const ext = path.extname(caminhoFinal).toLowerCase();
    const mime = MIME_TYPES[ext] || 'application/octet-stream';
    res.writeHead(200, {
      'Content-Type': mime,
      'Cache-Control': ext === '.html' || ext === '.js' || ext === '.css' ? 'no-cache' : 'public, max-age=3600',
    });
    fs.createReadStream(caminhoFinal).pipe(res);
  }

  const server = http.createServer(async (req, res) => {
    const urlObj = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    const pathname = urlObj.pathname;
    const metodo = (req.method || 'GET').toUpperCase();

    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, DELETE, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Assistente-Token');
    if (metodo === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    if (!pathname.startsWith('/api/')) {
      servirArquivoEstatico(req, res, pathname);
      return;
    }

    if (pathname === '/api/saude' && metodo === 'GET') {
      enviarJson(res, 200, { ok: true, nome: repo.config.nomeAssistente, agoraISO: new Date().toISOString() });
      return;
    }

    if (pathname === '/api/google/callback' && metodo === 'GET') {
      const code = String(urlObj.searchParams.get('code') || '');
      const state = String(urlObj.searchParams.get('state') || '');
      const erroGoogle = String(urlObj.searchParams.get('error') || '');
      if (erroGoogle || !code || !state || !google.statesPendentes.has(state)) {
        res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end('<h2>Não foi possível conectar a conta Google. Feche e tente novamente.</h2>');
        return;
      }
      const proto = String(req.headers['x-forwarded-proto'] || 'http').split(',')[0].trim();
      const redirectUriFallback = `${proto}://${req.headers.host}/api/google/callback`;
      try {
        await google.concluirCallback({ code, state, redirectUriFallback });
        const sufixoToken = token ? `/?token=${encodeURIComponent(token)}` : '/';
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(
          `<!doctype html><meta charset="utf-8"><body style="background:#060913;color:#f1f5f9;font-family:sans-serif;text-align:center;padding:40px"><h2>✅ Conta Google conectada à Aura!</h2><p>Agenda, Gmail e Drive liberados.</p><a href="${sufixoToken}" style="display:inline-block;margin-top:16px;padding:12px 20px;background:#38bdf8;color:#04111f;border-radius:12px;text-decoration:none;font-weight:700">Voltar para a Aura</a></body>`
        );
      } catch (erro) {
        res.writeHead(500, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(`<h2>Erro ao conectar Google: ${erro.message}</h2>`);
      }
      return;
    }

    if (!validarAutorizacao(req, urlObj, token)) {
      enviarJson(res, 401, { erro: 'Token de acesso inválido ou ausente.' });
      return;
    }

    try {
      if (pathname === '/api/eventos' && metodo === 'GET') {
        res.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache, no-transform',
          Connection: 'keep-alive',
        });
        res.write(`event: conectado\ndata: ${JSON.stringify({ ok: true, agoraISO: new Date().toISOString() })}\n\n`);
        clientesSse.add(res);

        // Reenvia alertas recentes ainda não dispensados (para celular que dormiu/reconectou)
        const pendentes = repo.obterAlertasPendentes(new Date());
        for (const lembrete of pendentes) {
          res.write(`event: lembrete_disparado\ndata: ${JSON.stringify(montarPayloadLembrete(lembrete))}\n\n`);
        }

        req.on('close', () => {
          clientesSse.delete(res);
        });
        return;
      }

      if (pathname === '/api/estado' && metodo === 'GET') {
        enviarJson(res, 200, {
          ...repo.obterSnapshotEstado(),
          vozesNeurais: VOZES_NEURAIS_PTBR,
          googleStatus: google.obterStatus(),
        });
        return;
      }

      if (pathname === '/api/google/status' && metodo === 'GET') {
        enviarJson(res, 200, google.obterStatus());
        return;
      }

      if (pathname === '/api/google/auth' && metodo === 'GET') {
        if (!google.obterStatus().credenciaisConfiguradas) {
          enviarJson(res, 400, { erro: 'Configure GOOGLE_CLIENT_ID e GOOGLE_CLIENT_SECRET no .env ou na nuvem antes de conectar.' });
          return;
        }
        const proto = String(req.headers['x-forwarded-proto'] || 'http').split(',')[0].trim();
        const redirectUriFallback = `${proto}://${req.headers.host}/api/google/callback`;
        const url = google.gerarUrlAutorizacao(redirectUriFallback);
        enviarJson(res, 200, { url });
        return;
      }

      if (pathname === '/api/google/desconectar' && metodo === 'POST') {
        google.desconectar();
        enviarJson(res, 200, { ok: true, googleStatus: google.obterStatus() });
        return;
      }

      if (pathname === '/api/voz' && (metodo === 'POST' || metodo === 'GET')) {
        let texto = '';
        let voz = '';
        let velocidade = repo.config.velocidadeVoz || 1.05;

        if (metodo === 'POST') {
          const body = await lerJsonBody(req);
          texto = String(body.texto || '');
          voz = String(body.voz || repo.config.vozNatural || 'pt-BR-FranciscaNeural');
          if (body.velocidade) velocidade = Number(body.velocidade) || velocidade;
        } else {
          texto = String(urlObj.searchParams.get('texto') || '');
          voz = String(urlObj.searchParams.get('voz') || repo.config.vozNatural || 'pt-BR-FranciscaNeural');
          if (urlObj.searchParams.get('velocidade')) {
            velocidade = Number(urlObj.searchParams.get('velocidade')) || velocidade;
          }
        }

        if (!texto.trim()) {
          enviarJson(res, 400, { erro: 'Informe o texto para gerar a voz.' });
          return;
        }

        const { buffer, vozUsada } = await sintetizadorVoz({ texto, voz, velocidade });
        res.writeHead(200, {
          'Content-Type': 'audio/mpeg',
          'Content-Length': String(buffer.length),
          'Cache-Control': 'no-store',
          'X-Voz-Usada': vozUsada,
        });
        res.end(buffer);
        return;
      }

      if (pathname === '/api/config' && metodo === 'PATCH') {
        const body = await lerJsonBody(req);
        const config = repo.atualizarConfig(body);
        broadcastSse('estado_atualizado', repo.obterSnapshotEstado());
        enviarJson(res, 200, { config });
        return;
      }

      if (pathname === '/api/conversar' && metodo === 'POST') {
        const body = await lerJsonBody(req);
        const resposta = await conversarComAssistente({
          repo,
          texto: body.texto || '',
          audioBase64: body.audioBase64 || '',
          audioMime: body.audioMime || 'audio/webm',
          imagemBase64: body.imagemBase64 || '',
          imagemMime: body.imagemMime || 'image/jpeg',
          clienteGemini,
          googleCliente: google,
          pesquisadorWeb,
          onAprendizadoAtualizado: () => {
            broadcastSse('estado_atualizado', { ...repo.obterSnapshotEstado(), googleStatus: google.obterStatus() });
          },
        });
        const estado = { ...repo.obterSnapshotEstado(), googleStatus: google.obterStatus() };
        broadcastSse('estado_atualizado', estado);
        enviarJson(res, 200, { resposta, estado });
        return;
      }

      if (pathname === '/api/briefing' && metodo === 'POST') {
        const resposta = await gerarBriefingDia({ repo, clienteGemini, googleCliente: google });
        const estado = { ...repo.obterSnapshotEstado(), googleStatus: google.obterStatus() };
        broadcastSse('estado_atualizado', estado);
        enviarJson(res, 200, { resposta, estado });
        return;
      }

      if (pathname === '/api/escuta' && metodo === 'POST') {
        const body = await lerJsonBody(req);
        const resultado = await processarEscutaAmbiente({
          repo,
          texto: body.texto || '',
          audioBase64: body.audioBase64 || '',
          audioMime: body.audioMime || 'audio/webm',
          fonte: body.fonte || 'escuta_ambiente',
          clienteGemini,
        });
        const estado = repo.obterSnapshotEstado();
        if (resultado.relevante) {
          broadcastSse('escuta_capturada', {
            resumo: resultado.resumoCurto,
            urgenteFalarAgora: resultado.urgenteFalarAgora,
            falaSeUrgente: resultado.falaSeUrgente,
            acoes: resultado.acoes,
          });
          broadcastSse('estado_atualizado', estado);
        }
        enviarJson(res, 200, { resultado, estado });
        return;
      }

      if (pathname === '/api/push/chave' && metodo === 'GET') {
        enviarJson(res, 200, { publicKey: pushMgr.obterChavePublica() });
        return;
      }

      if (pathname === '/api/push/inscrever' && metodo === 'POST') {
        const body = await lerJsonBody(req);
        const salva = pushMgr.inscrever(body.subscription || body);
        if (!salva) {
          enviarJson(res, 400, { erro: 'Assinatura Push inválida.' });
          return;
        }
        enviarJson(res, 200, { ok: true, ...salva });
        return;
      }

      if (pathname === '/api/push/testar' && metodo === 'POST') {
        const resPush = await pushMgr.enviarParaTodos({
          titulo: `🔔 ${repo.config.nomeAssistente} em segundo plano`,
          corpo: 'Notificações em segundo plano estão funcionando!',
          tag: 'aura-teste',
        });
        enviarJson(res, 200, {
          ok: resPush.enviados > 0,
          inscritos: pushMgr.inscricoes.length,
          ...resPush,
        });
        return;
      }

      if (pathname === '/api/alarmes-pendentes' && metodo === 'GET') {
        enviarJson(res, 200, {
          alarmes: repo.obterAlarmesParaAgendar(new Date()),
          alertasPendentes: repo.obterAlertasPendentes(new Date()),
          agoraISO: new Date().toISOString(),
        });
        return;
      }

      if (pathname === '/api/sms-android' && metodo === 'POST') {
        const body = await lerJsonBody(req);
        const remetente = String(body.remetente || body.numero || 'SMS').trim().slice(0, 80);
        const texto = String(body.texto || body.mensagem || '').trim().slice(0, 600);
        if (!texto) {
          enviarJson(res, 400, { erro: 'Informe o texto do SMS.' });
          return;
        }
        const salvo = repo.registrarSms({ remetente, texto });
        let resultado = { relevante: false, acoes: {} };
        try {
          resultado = await processarEscutaAmbiente({
            repo,
            texto: `SMS de ${remetente}: ${salvo?.texto || texto}`,
            fonte: 'sms_android',
            clienteGemini,
          });
        } catch (erroIa) {
          resultado = { relevante: false, erroIa: erroIa?.message || 'IA ocupada', acoes: {} };
        }
        const estado = repo.obterSnapshotEstado();
        if (resultado.relevante) {
          broadcastSse('escuta_capturada', {
            resumo: resultado.resumoCurto,
            urgenteFalarAgora: resultado.urgenteFalarAgora,
            falaSeUrgente: resultado.falaSeUrgente,
            acoes: resultado.acoes,
          });
        }
        broadcastSse('estado_atualizado', estado);
        enviarJson(res, 200, { ok: true, sms: salvo, resultado, estado });
        return;
      }

      if (pathname === '/api/notificacao-android' && metodo === 'POST') {
        const body = await lerJsonBody(req);
        const app = String(body.app || 'Android').trim().slice(0, 60);
        const titulo = String(body.titulo || '').trim().slice(0, 140);
        const texto = String(body.texto || body.mensagem || '').trim().slice(0, 500);
        const combinado = [titulo, texto].filter(Boolean).join(': ');
        if (!combinado) {
          enviarJson(res, 400, { erro: 'Informe titulo ou texto da notificação.' });
          return;
        }
        const notifSalva = repo.registrarNotificacaoAndroid({ app, titulo, texto });
        const textoSeguro = [notifSalva?.titulo, notifSalva?.texto].filter(Boolean).join(': ') || combinado;
        let resultado = { relevante: false, acoes: {} };
        try {
          resultado = await processarEscutaAmbiente({
            repo,
            texto: textoSeguro,
            fonte: `notificacao_${app}`,
            clienteGemini,
          });
        } catch (erroIa) {
          resultado = { relevante: false, erroIa: erroIa?.message || 'IA ocupada', acoes: {} };
        }
        const estado = repo.obterSnapshotEstado();
        if (resultado.relevante) {
          broadcastSse('escuta_capturada', {
            resumo: resultado.resumoCurto,
            urgenteFalarAgora: resultado.urgenteFalarAgora,
            falaSeUrgente: resultado.falaSeUrgente,
            acoes: resultado.acoes,
          });
        }
        broadcastSse('estado_atualizado', estado);
        enviarJson(res, 200, { ok: true, notificacao: notifSalva, resultado, estado });
        return;
      }

      if (pathname === '/api/lembretes' && metodo === 'POST') {
        const body = await lerJsonBody(req);
        const criado = repo.adicionarLembrete({
          titulo: body.titulo,
          dataHoraISO: body.dataHoraISO || null,
          recorrencia: body.recorrencia || 'nenhuma',
          observacao: body.observacao || '',
          origem: 'manual',
        });
        if (!criado) {
          enviarJson(res, 400, { erro: 'Informe o título do lembrete.' });
          return;
        }
        const estado = repo.obterSnapshotEstado();
        broadcastSse('estado_atualizado', estado);
        enviarJson(res, 201, { lembrete: criado, estado });
        return;
      }

      const matchLembrete = pathname.match(/^\/api\/lembretes\/([^/]+)$/);
      if (matchLembrete) {
        const id = decodeURIComponent(matchLembrete[1]);
        if (metodo === 'PATCH') {
          const body = await lerJsonBody(req);
          const atualizado = repo.atualizarLembrete(id, {
            titulo: body.titulo,
            dataHoraISO: body.dataHoraISO,
            recorrencia: body.recorrencia,
            observacao: body.observacao,
            concluido: typeof body.concluido === 'boolean' ? body.concluido : undefined,
            adiarMinutos: typeof body.adiarMinutos === 'number' ? body.adiarMinutos : undefined,
            dispensar: body.dispensar === true,
          });
          if (!atualizado) {
            enviarJson(res, 404, { erro: 'Lembrete não encontrado.' });
            return;
          }
          const estado = repo.obterSnapshotEstado();
          broadcastSse('estado_atualizado', estado);
          enviarJson(res, 200, { lembrete: atualizado, estado });
          return;
        }
        if (metodo === 'DELETE') {
          const removido = repo.removerLembrete(id);
          if (!removido) {
            enviarJson(res, 404, { erro: 'Lembrete não encontrado.' });
            return;
          }
          const estado = repo.obterSnapshotEstado();
          broadcastSse('estado_atualizado', estado);
          enviarJson(res, 200, { ok: true, estado });
          return;
        }
      }

      if (pathname === '/api/memorias' && metodo === 'POST') {
        const body = await lerJsonBody(req);
        const criada = repo.adicionarMemoria({
          fato: body.fato,
          categoria: body.categoria || 'geral',
          origem: 'manual',
        });
        if (!criada) {
          enviarJson(res, 400, { erro: 'Informe o fato para memorizar.' });
          return;
        }
        if (criada.bloqueadoSensivel) {
          enviarJson(res, 400, { erro: 'Dado sensível bloqueado por segurança (senha/CPF/cartão).' });
          return;
        }
        const estado = repo.obterSnapshotEstado();
        broadcastSse('estado_atualizado', estado);
        enviarJson(res, 201, { memoria: criada, estado });
        return;
      }

      const matchMemoria = pathname.match(/^\/api\/memorias\/([^/]+)$/);
      if (matchMemoria && metodo === 'PATCH') {
        const id = decodeURIComponent(matchMemoria[1]);
        const body = await lerJsonBody(req);
        const atualizada = repo.atualizarMemoria(id, {
          fato: body.fato,
          categoria: body.categoria,
        });
        if (!atualizada) {
          enviarJson(res, 404, { erro: 'Memória não encontrada.' });
          return;
        }
        if (atualizada.bloqueadoSensivel) {
          enviarJson(res, 400, { erro: 'Dado sensível bloqueado por segurança.' });
          return;
        }
        const estado = repo.obterSnapshotEstado();
        broadcastSse('estado_atualizado', estado);
        enviarJson(res, 200, { memoria: atualizada, estado });
        return;
      }

      if (matchMemoria && metodo === 'DELETE') {
        const id = decodeURIComponent(matchMemoria[1]);
        const removida = repo.removerMemoria(id);
        if (!removida) {
          enviarJson(res, 404, { erro: 'Memória não encontrada.' });
          return;
        }
        const estado = repo.obterSnapshotEstado();
        broadcastSse('estado_atualizado', estado);
        enviarJson(res, 200, { ok: true, estado });
        return;
      }

      if (pathname === '/api/conversas' && metodo === 'DELETE') {
        repo.limparConversas();
        const estado = repo.obterSnapshotEstado();
        broadcastSse('estado_atualizado', estado);
        enviarJson(res, 200, { ok: true, estado });
        return;
      }

      const matchPerfil = pathname.match(/^\/api\/perfil\/([^/]+)\/(\d+)$/);
      if (matchPerfil && metodo === 'DELETE') {
        const categoria = decodeURIComponent(matchPerfil[1]);
        const indice = Number.parseInt(matchPerfil[2], 10);
        const ok = repo.removerFatoPerfil(categoria, indice);
        if (!ok) {
          enviarJson(res, 404, { erro: 'Fato não encontrado no perfil.' });
          return;
        }
        const estado = repo.obterSnapshotEstado();
        broadcastSse('estado_atualizado', estado);
        enviarJson(res, 200, { ok: true, estado });
        return;
      }

      if (pathname === '/api/whatsapp/testar' && metodo === 'POST') {
        const resZap = await enviarNotificacaoWhatsApp({
          repo,
          titulo: `🔔 Teste da ${repo.config.nomeAssistente}`,
          texto: 'Se você recebeu esta mensagem no WhatsApp, suas notificações automáticas da Aura estão funcionando!',
          forcar: true,
        });
        enviarJson(res, 200, resZap);
        return;
      }

      if (pathname === '/api/backup' && metodo === 'GET') {
        enviarJson(res, 200, repo.exportarBackup());
        return;
      }

      if (pathname === '/api/backup' && metodo === 'POST') {
        const body = await lerJsonBody(req);
        repo.importarBackup(body);
        const estado = repo.obterSnapshotEstado();
        broadcastSse('estado_atualizado', estado);
        enviarJson(res, 200, { ok: true, estado });
        return;
      }

      enviarJson(res, 404, { erro: 'Rota não encontrada.' });
    } catch (erro) {
      const rawMsg = String(erro?.message || 'Erro interno no assistente.');
      let msgAmigavel = rawMsg;
      if (/503|UNAVAILABLE|high demand|overloaded/i.test(rawMsg)) {
        msgAmigavel = 'O servidor do Gemini está com pico de acessos agora. Tente falar de novo em alguns segundos.';
      } else if (/429|RESOURCE_EXHAUSTED|quota/i.test(rawMsg)) {
        msgAmigavel = 'Cota momentânea gratuita do Gemini atingida. Aguarde alguns segundos e tente de novo.';
      } else if (/API_KEY_INVALID|API key not valid/i.test(rawMsg)) {
        msgAmigavel = 'Chave GEMINI_API_KEY inválida ou expirada no servidor.';
      }
      const status = erro?.statusCode || (/503|429/.test(rawMsg) ? 503 : 500);
      enviarJson(res, status, { erro: msgAmigavel });
    }
  });

  function fechar() {
    if (timerScheduler) clearInterval(timerScheduler);
    if (timerPing) clearInterval(timerPing);
    for (const res of clientesSse) {
      try {
        res.end();
      } catch {
        // ignora
      }
    }
    clientesSse.clear();
    return new Promise((resolve) => server.close(() => resolve()));
  }

  return {
    server,
    repo,
    fechar,
    verificarLembretesVencidos,
    broadcastSse,
  };
}
