import fs from 'node:fs';
import path from 'node:path';
import { escritaAtomicaArquivo } from './config.js';

export function limparNumeroWhatsApp(numero = '') {
  return String(numero || '').replace(/\D/g, '').slice(0, 18);
}

export function formatarLembreteWhatsApp(lembrete, nomeAssistente = 'Aura') {
  const horario = lembrete?.dataHoraISO
    ? new Date(lembrete.dataHoraISO).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })
    : 'Agora';
  const partes = [`⏰ *Lembrete — ${nomeAssistente}*`, `📌 *${lembrete?.titulo || 'Lembrete'}*`, `🕒 ${horario}`];
  if (lembrete?.observacao) partes.push(`📝 ${lembrete.observacao}`);
  return partes.join('\n');
}

function enfileirarNoBotWhatsApp(pastaWhatsApp, { numeroDestino = '', texto = '' }) {
  if (!pastaWhatsApp || !fs.existsSync(pastaWhatsApp)) return false;
  const arquivoFila = path.join(pastaWhatsApp, 'fila_notificacoes_aura.json');
  let atual = [];
  try {
    if (fs.existsSync(arquivoFila)) {
      const raw = fs.readFileSync(arquivoFila, 'utf8');
      const parsed = raw.trim() ? JSON.parse(raw) : [];
      if (Array.isArray(parsed)) atual = parsed;
    }
  } catch {
    atual = [];
  }

  atual.push({
    id: `aura_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    numeroDestino: limparNumeroWhatsApp(numeroDestino),
    texto: String(texto || '').slice(0, 1500),
    criadoEm: new Date().toISOString(),
  });

  if (atual.length > 50) atual = atual.slice(-50);
  escritaAtomicaArquivo(arquivoFila, JSON.stringify(atual, null, 2));
  return true;
}

export async function enviarNotificacaoWhatsApp({
  repo,
  titulo = '',
  texto = '',
  forcar = false,
  fetchImpl = globalThis.fetch,
}) {
  if (!repo?.config) return { enviado: false, motivo: 'sem_config' };
  if (!forcar && repo.config.notificarWhatsAppAutomatico === false) {
    return { enviado: false, motivo: 'desativado' };
  }

  const msg = [titulo ? `*${titulo}*` : '', String(texto || '').trim()].filter(Boolean).join('\n');
  if (!msg) return { enviado: false, motivo: 'vazio' };

  const numeroDestino = limparNumeroWhatsApp(repo.config.whatsappNumeroDestino || '');
  const callmebotKey = String(repo.config.callmebotApiKey || '').trim();

  let viaBot = false;
  let viaCallMeBot = false;
  let erro = '';

  try {
    viaBot = enfileirarNoBotWhatsApp(repo.pastaWhatsApp, { numeroDestino, texto: msg });
  } catch (e) {
    erro = e?.message || 'falha_fila_bot';
  }

  if (callmebotKey && numeroDestino && typeof fetchImpl === 'function') {
    try {
      const url = `https://api.callmebot.com/whatsapp.php?phone=${encodeURIComponent(numeroDestino)}&text=${encodeURIComponent(msg)}&apikey=${encodeURIComponent(callmebotKey)}`;
      const resp = await fetchImpl(url);
      viaCallMeBot = Boolean(resp?.ok);
      if (!resp?.ok && !erro) erro = `CallMeBot HTTP ${resp?.status || 0}`;
    } catch (e) {
      if (!erro) erro = e?.message || 'falha_callmebot';
    }
  }

  return {
    enviado: viaBot || viaCallMeBot,
    viaBot,
    viaCallMeBot,
    numeroDestino,
    erro,
  };
}
