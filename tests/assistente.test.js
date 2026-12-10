import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { RepositorioAssistente } from '../src/storage.js';
import { conversarComAssistente, processarEscutaAmbiente } from '../src/brain.js';
import { criarServidorAssistente } from '../src/server.js';
import { GerenciadorPush } from '../src/push.js';
import { ClienteGoogleWorkspace } from '../src/google.js';

function criarDirTemp() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'my-asistente-test-'));
}

function criarMockGemini(respostaObj) {
  const chamadas = [];
  return {
    chamadas,
    models: {
      async generateContent(params) {
        chamadas.push(params);
        const out = typeof respostaObj === 'function' ? respostaObj(params) : respostaObj;
        return { text: JSON.stringify(out) };
      },
    },
  };
}

test('storage: lembretes, recorrencia, soneca, alertas pendentes e bloqueio sensivel', () => {
  const dir = criarDirTemp();
  try {
    const repo = new RepositorioAssistente(dir, { pastaWhatsApp: '' });

    const agora = new Date('2026-12-08T10:00:00-03:00');
    const lem = repo.adicionarLembrete({
      titulo: 'Tomar remédio',
      dataHoraISO: '2026-12-08T09:55:00-03:00',
      recorrencia: 'diario',
    });
    assert.ok(lem?.id);

    const dup = repo.adicionarLembrete({
      titulo: 'Tomar remédio',
      dataHoraISO: '2026-12-08T09:57:00-03:00',
      recorrencia: 'diario',
    });
    assert.equal(dup.id, lem.id);

    const disparados = repo.coletarLembretesParaDisparar(agora);
    assert.equal(disparados.length, 1);
    assert.equal(disparados[0].titulo, 'Tomar remédio');

    // Alerta recente ainda não dispensado aparece em obterAlertasPendentes
    const pendentesAlerta = repo.obterAlertasPendentes(agora);
    assert.equal(pendentesAlerta.length, 1);
    assert.equal(pendentesAlerta[0].id, lem.id);

    // Dispensar remove de alertasPendentes
    repo.atualizarLembrete(lem.id, { dispensar: true });
    assert.equal(repo.obterAlertasPendentes(agora).length, 0);

    // Soneca adiando 5 minutos
    const adiado = repo.atualizarLembrete(lem.id, { adiarMinutos: 5 });
    assert.equal(adiado.notificadoEm, null);
    assert.equal(adiado.dispensadoEm, null);

    const bloqueada = repo.adicionarMemoria({ fato: 'Minha senha do banco é 123456', categoria: 'financas' });
    assert.equal(bloqueada.bloqueadoSensivel, true);
    assert.equal(repo.listarMemorias().length, 0);

    const okMem = repo.adicionarMemoria({ fato: 'Chave reserva está na gaveta da sala', categoria: 'lugar_objeto' });
    assert.ok(okMem?.id);
    const corrigida = repo.atualizarMemoria(okMem.id, { fato: 'Chave reserva está no porta-chaves' });
    assert.equal(corrigida.fato, 'Chave reserva está no porta-chaves');
    assert.equal(repo.listarMemorias().length, 1);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('brain: cria e edita lembrete, corrige memoria existente e suporta imagem da camera', async () => {
  const dir = criarDirTemp();
  try {
    const repo = new RepositorioAssistente(dir, { pastaWhatsApp: '' });
    const existente = repo.adicionarLembrete({ titulo: 'Pagar água' });
    const memAntiga = repo.adicionarMemoria({ fato: 'Esposa chama Roseana', categoria: 'pessoa' });

    const mockAi = criarMockGemini({
      fala: 'Beleza Moisés! Já corrigi o nome pra Rogeana, marquei a água como paga e agendei a oficina amanhã às nove.',
      expressao: 'feliz',
      novosLembretes: [
        {
          titulo: 'Levar carro na oficina',
          dataHoraISO: '2026-12-09T09:00:00-03:00',
          recorrencia: 'nenhuma',
          observacao: 'Trocar óleo',
        },
      ],
      concluirLembretesIds: [existente.id],
      atualizarMemorias: [
        {
          id: memAntiga.id,
          categoria: 'pessoa',
          fato: 'A esposa do Moisés se chama Rogeana.',
        },
      ],
    });

    const resp = await conversarComAssistente({
      repo,
      texto: 'Corrige o nome da minha esposa para Rogeana, já paguei a água e me lembra da oficina amanhã às 9h.',
      imagemBase64: 'data:image/jpeg;base64,AAAA',
      imagemMime: 'image/jpeg',
      clienteGemini: mockAi,
    });

    assert.equal(resp.expressao, 'feliz');
    assert.equal(resp.acoes.lembretesCriados.length, 1);
    assert.equal(resp.acoes.lembretesConcluidos.length, 1);
    assert.equal(resp.acoes.memoriasAtualizadas.length, 1);

    const partesEnviadas = mockAi.chamadas[0].contents[0].parts;
    assert.ok(partesEnviadas.some((p) => p.inlineData?.mimeType === 'image/jpeg'));

    const repoRecarregado = new RepositorioAssistente(dir, { pastaWhatsApp: '' });
    const pago = repoRecarregado.listarLembretes().find((l) => l.id === existente.id);
    assert.equal(pago.concluido, true);
    assert.equal(repoRecarregado.listarMemorias().length, 1);
    assert.equal(repoRecarregado.listarMemorias()[0].fato, 'A esposa do Moisés se chama Rogeana.');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('brain: escuta ambiente silenciosa extrai lembrete de notificacao', async () => {
  const dir = criarDirTemp();
  try {
    const repo = new RepositorioAssistente(dir, { pastaWhatsApp: '' });
    const mockAi = criarMockGemini({
      relevante: true,
      resumoCurto: 'Dentista confirmado para quinta às 15h',
      urgenteFalarAgora: false,
      falaSeUrgente: '',
      novosLembretes: [
        {
          titulo: 'Consulta no dentista',
          dataHoraISO: '2026-12-10T15:00:00-03:00',
          recorrencia: 'nenhuma',
        },
      ],
      novasMemorias: [],
    });

    const res = await processarEscutaAmbiente({
      repo,
      texto: 'Clínica Sorriso: Confirmamos seu horário quinta às 15h.',
      fonte: 'notificacao_WhatsApp',
      clienteGemini: mockAi,
    });

    assert.equal(res.relevante, true);
    assert.equal(res.acoes.lembretesCriados.length, 1);
    assert.equal(repo.listarDiario().length, 1);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('server: serve PWA, protege com token, gera voz neural e reenvia alerta via SSE', async () => {
  const dir = criarDirTemp();
  const repo = new RepositorioAssistente(dir, { pastaWhatsApp: '' });
  const mockAi = criarMockGemini({
    fala: 'Oi Moisés, tudo certo por aqui!',
    expressao: 'carinhoso',
    novosLembretes: [],
    novasMemorias: [],
  });
  const mockTts = async ({ texto }) => ({
    buffer: Buffer.from(`MP3_MOCK:${texto}`),
    vozUsada: 'pt-BR-FranciscaNeural',
  });

  const { server, fechar, verificarLembretesVencidos } = criarServidorAssistente({
    repo,
    pastaWeb: path.resolve('public'),
    clienteGemini: mockAi,
    sintetizadorVoz: mockTts,
    token: 'segredo123',
    intervaloSchedulerMs: 0,
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const htmlResp = await fetch(`${baseUrl}/`);
    assert.equal(htmlResp.status, 200);
    const html = await htmlResp.text();
    assert.match(html, /faceSvg/);

    const semToken = await fetch(`${baseUrl}/api/estado`);
    assert.equal(semToken.status, 401);

    const headers = { 'Content-Type': 'application/json', 'X-Assistente-Token': 'segredo123' };
    const estResp = await fetch(`${baseUrl}/api/estado`, { headers });
    assert.equal(estResp.status, 200);
    const estJson = await estResp.json();
    assert.ok(Array.isArray(estJson.vozesNeurais));

    // Endpoint de voz neural
    const vozResp = await fetch(`${baseUrl}/api/voz`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ texto: 'Olá Moisés' }),
    });
    assert.equal(vozResp.status, 200);
    assert.equal(vozResp.headers.get('content-type'), 'audio/mpeg');
    const vozBuf = Buffer.from(await vozResp.arrayBuffer()).toString('utf8');
    assert.match(vozBuf, /MP3_MOCK:Olá Moisés/);

    const convResp = await fetch(`${baseUrl}/api/conversar`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ texto: 'Oi Aura' }),
    });
    assert.equal(convResp.status, 200);
    const convData = await convResp.json();
    assert.equal(convData.resposta.expressao, 'carinhoso');

    await fetch(`${baseUrl}/api/lembretes`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        titulo: 'Reunião importante',
        dataHoraISO: '2026-12-08T08:00:00-03:00',
      }),
    });

    const controller = new AbortController();
    const sseResp = await fetch(`${baseUrl}/api/eventos?token=segredo123`, {
      signal: controller.signal,
    });
    assert.equal(sseResp.status, 200);

    const reader = sseResp.body.getReader();
    const decoder = new TextDecoder();

    const primeiro = await reader.read();
    assert.match(decoder.decode(primeiro.value), /event: conectado/);

    verificarLembretesVencidos(new Date('2026-12-08T10:00:00-03:00'));
    const segundo = await reader.read();
    const textoEvento = decoder.decode(segundo.value);
    assert.match(textoEvento, /event: lembrete_disparado/);
    assert.match(textoEvento, /Reunião importante/);

    controller.abort();
  } finally {
    await fechar();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('push + sms + notificacoes + alarmes pendentes: segundo plano e limpeza de inscricao expirada', async () => {
  const dir = criarDirTemp();
  const repo = new RepositorioAssistente(dir, { pastaWhatsApp: '' });
  const pushEnviados = [];

  const mockWebPush = {
    generateVAPIDKeys: () => ({ publicKey: 'PUB_KEY_TEST', privateKey: 'PRIV_KEY_TEST' }),
    setVapidDetails: () => {},
    async sendNotification(sub, payload) {
      if (sub.endpoint.includes('expirado')) {
        const err = new Error('Gone');
        err.statusCode = 410;
        throw err;
      }
      pushEnviados.push({ sub, payload: JSON.parse(payload) });
    },
  };

  const pushMgr = new GerenciadorPush(dir, { clientePush: mockWebPush });

  const mockAi = criarMockGemini((params) => {
    const instr = params?.config?.systemInstruction || '';
    if (instr.includes('MODO DE MONITORAMENTO')) {
      return {
        relevante: true,
        resumoCurto: 'Entrega prevista hoje às 18h',
        urgenteFalarAgora: false,
        falaSeUrgente: '',
        novosLembretes: [{ titulo: 'Receber entrega', dataHoraISO: new Date(Date.now() + 60 * 60 * 1000).toISOString() }],
        novasMemorias: [],
      };
    }
    return {
      fala: 'Você recebeu um SMS da transportadora e uma mensagem no WhatsApp.',
      expressao: 'feliz',
      novosLembretes: [],
      novasMemorias: [],
    };
  });

  const { server, fechar, verificarLembretesVencidos } = criarServidorAssistente({
    repo,
    pastaWeb: path.resolve('public'),
    clienteGemini: mockAi,
    gerenciadorPush: pushMgr,
    token: 'tok999',
    intervaloSchedulerMs: 0,
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;
  const headers = { 'Content-Type': 'application/json', 'X-Assistente-Token': 'tok999' };

  try {
    // 1. Chave pública + inscrição Push (uma válida e uma expirada)
    const chaveResp = await fetch(`${baseUrl}/api/push/chave`, { headers });
    assert.equal(chaveResp.status, 200);
    assert.equal((await chaveResp.json()).publicKey, 'PUB_KEY_TEST');

    await fetch(`${baseUrl}/api/push/inscrever`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        endpoint: 'https://push.example/valido',
        keys: { p256dh: 'abc', auth: 'def' },
      }),
    });
    await fetch(`${baseUrl}/api/push/inscrever`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        endpoint: 'https://push.example/expirado',
        keys: { p256dh: 'abc', auth: 'def' },
      }),
    });

    // 2. SMS recebido e bloqueio de SMS sensível
    const smsResp = await fetch(`${baseUrl}/api/sms-android`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        remetente: 'Transportadora',
        texto: 'Seu pacote chega hoje às 18h.',
      }),
    });
    assert.equal(smsResp.status, 200);
    assert.equal(repo.listarSms().length, 1);

    const smsBanco = await fetch(`${baseUrl}/api/sms-android`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        remetente: 'Banco',
        texto: 'Fatura vence dia 10. Seu código de segurança é 998877. Nunca informe sua senha.',
      }),
    });
    const bancoJson = await smsBanco.json();
    assert.equal(bancoJson.ok, true);
    assert.doesNotMatch(bancoJson.sms.texto, /998877/);
    assert.match(bancoJson.sms.texto, /\[código oculto\]/);
    assert.equal(repo.listarSms().length, 2);

    // 3. Notificação do WhatsApp encaminhada
    const zapResp = await fetch(`${baseUrl}/api/notificacao-android`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        app: 'WhatsApp',
        titulo: 'Rogeana',
        texto: 'Traz pão quando voltar',
      }),
    });
    assert.equal(zapResp.status, 200);
    assert.equal(repo.listarNotificacoesAndroid().length, 1);

    // 4. Contexto do brain inclui SMS e notificação do WhatsApp
    await fetch(`${baseUrl}/api/conversar`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ texto: 'O que chegou no meu celular?' }),
    });
    const sysInstr =
      [...mockAi.chamadas]
        .reverse()
        .find((c) => c.config?.systemInstruction?.includes('assistente pessoal completo'))
        ?.config?.systemInstruction || '';
    assert.match(sysInstr, /Transportadora/);
    assert.match(sysInstr, /Rogeana: Traz pão quando voltar/);

    // 5. Endpoint de alarmes nativos + disparo Web Push limpa inscrição expirada
    const alarmResp = await fetch(`${baseUrl}/api/alarmes-pendentes`, { headers });
    const alarmData = await alarmResp.json();
    assert.ok(alarmData.alarmes.length >= 1);

    await fetch(`${baseUrl}/api/lembretes`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ titulo: 'Remédio agora', dataHoraISO: '2026-12-09T00:00:00-03:00' }),
    });
    verificarLembretesVencidos(new Date('2026-12-09T00:10:00-03:00'));
    await new Promise((r) => setTimeout(r, 30));

    assert.equal(pushEnviados.length, 1);
    assert.match(pushEnviados[0].payload.titulo, /Remédio agora/);
    assert.equal(pushMgr.inscricoes.length, 1);
  } finally {
    await fechar();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('google workspace + acoesCelular + pesquisa web: consulta Gmail, cria evento Agenda e abre app', async () => {
  const dir = criarDirTemp();
  const repo = new RepositorioAssistente(dir, { pastaWhatsApp: '' });
  const chamadasGoogle = [];

  const mockFetch = async (url, opts = {}) => {
    chamadasGoogle.push({ url: String(url), method: opts.method || 'GET', body: opts.body || '' });
    if (String(url).includes('/calendar/v3/calendars/primary/events') && opts.method === 'POST') {
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify({ id: 'ev_1', summary: 'Dentista', start: { dateTime: '2026-12-10T14:00:00Z' } }),
      };
    }
    if (String(url).includes('/calendar/v3/calendars/primary/events')) {
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify({ items: [{ id: 'ev_0', summary: 'Reunião TI', start: { dateTime: '2026-12-09T19:00:00-03:00' } }] }),
      };
    }
    if (String(url).includes('/gmail/v1/users/me/messages?')) {
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify({ messages: [{ id: 'm1' }] }),
      };
    }
    if (String(url).includes('/gmail/v1/users/me/messages/m1')) {
      return {
        ok: true,
        status: 200,
        text: async () =>
          JSON.stringify({
            id: 'm1',
            snippet: 'Boleto de energia disponível',
            payload: { headers: [{ name: 'From', value: 'CPFL' }, { name: 'Subject', value: 'Fatura Dezembro' }] },
          }),
      };
    }
    if (String(url).includes('/drive/v3/files')) {
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify({ files: [{ id: 'f1', name: 'Contrato.pdf', mimeType: 'application/pdf' }] }),
      };
    }
    return { ok: true, status: 200, text: async () => '{}' };
  };

  const google = new ClienteGoogleWorkspace(dir, { fetchImpl: mockFetch });
  google.salvarTokens({ access_token: 'tok_google', refresh_token: 'ref_google', expires_at: Date.now() + 3600000, email: 'moises@gmail.com' });

  let turno = 0;
  const mockAi = criarMockGemini(() => {
    turno++;
    if (turno === 1) {
      return {
        fala: 'Deixa eu conferir seu e-mail e a web.',
        expressao: 'pensando',
        acoesGoogle: {
          buscarEmailQuery: 'CPFL',
          pesquisarWebQuery: 'cotação dólar hoje',
          criarEventoAgenda: { titulo: 'Dentista', inicioISO: '2026-12-10T11:00:00-03:00' },
        },
        acoesCelular: [{ tipo: 'abrir_app', alvo: 'WhatsApp' }],
      };
    }
    return {
      fala: 'Achei seu e-mail da CPFL sobre a fatura de dezembro, marquei o dentista na Google Agenda e já estou abrindo o WhatsApp.',
      expressao: 'feliz',
      acoesGoogle: {
        criarEventoAgenda: { titulo: 'Dentista', inicioISO: '2026-12-10T11:00:00-03:00' },
      },
      acoesCelular: [{ tipo: 'abrir_app', alvo: 'WhatsApp' }],
    };
  });

  const mockWeb = async (q) => ({ consulta: q, resumo: 'Dólar hoje está em R$ 5,80.' });

  const { server, fechar } = criarServidorAssistente({
    repo,
    pastaWeb: path.resolve('public'),
    clienteGemini: mockAi,
    googleCliente: google,
    pesquisadorWeb: mockWeb,
    token: '',
    intervaloSchedulerMs: 0,
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const est = await (await fetch(`${baseUrl}/api/estado`)).json();
    assert.equal(est.googleStatus.conectado, true);
    assert.equal(est.googleStatus.email, 'moises@gmail.com');

    const resp = await (
      await fetch(`${baseUrl}/api/conversar`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ texto: 'Vê meu e-mail da CPFL, marca dentista e abre o WhatsApp' }),
      })
    ).json();

    assert.equal(resp.resposta.acoes.acoesCelular[0].alvo, 'WhatsApp');
    assert.equal(resp.resposta.acoes.googleExecutado.eventoAgenda.titulo, 'Dentista');
    assert.match(resp.resposta.fala, /CPFL/);
    assert.ok(chamadasGoogle.some((c) => c.url.includes('calendar') && c.method === 'POST'));
  } finally {
    await fechar();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('aprendizado continuo do usuario, remocao via API e backup/restauracao', async () => {
  const dir = criarDirTemp();
  const repo = new RepositorioAssistente(dir);

  let chamadas = 0;
  const mockAi = criarMockGemini(() => {
    chamadas += 1;
    if (chamadas === 1) {
      return {
        fala: 'Que legal! Vou lembrar disso sobre você.',
        expressao: 'feliz',
      };
    }
    return {
      teveFatoNovo: true,
      identidade: ['Mora em Goiânia'],
      familiaEPessoas: [],
      rotinaEHorarios: [],
      gostosEPreferencias: ['Gosta de café sem açúcar'],
      objetivosEProjetos: [],
      removerFatosAntigos: [],
    };
  });

  await conversarComAssistente({
    repo,
    clienteGemini: mockAi,
    texto: 'Eu moro em Goiânia e gosto de café sem açúcar todo dia de manhã.',
    aguardarAprendizado: true,
  });

  assert.ok(repo.perfilAprendido.identidade.includes('Mora em Goiânia'));
  assert.ok(repo.perfilAprendido.gostosEPreferencias.includes('Gosta de café sem açúcar'));

  const { server, fechar } = criarServidorAssistente({
    repo,
    pastaWeb: path.resolve('public'),
    clienteGemini: mockAi,
    token: '',
    intervaloSchedulerMs: 0,
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const est = await (await fetch(`${baseUrl}/api/estado`)).json();
    assert.ok(est.perfilAprendido.identidade.includes('Mora em Goiânia'));

    const backup = await (await fetch(`${baseUrl}/api/backup`)).json();
    assert.ok(backup.perfilAprendido.gostosEPreferencias.includes('Gosta de café sem açúcar'));

    const delResp = await (
      await fetch(`${baseUrl}/api/perfil/gostosEPreferencias/0`, { method: 'DELETE' })
    ).json();
    assert.equal(delResp.ok, true);
    assert.equal(delResp.estado.perfilAprendido.gostosEPreferencias.length, 0);

    const restResp = await (
      await fetch(`${baseUrl}/api/backup`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(backup),
      })
    ).json();
    assert.equal(restResp.ok, true);
    assert.ok(restResp.estado.perfilAprendido.gostosEPreferencias.includes('Gosta de café sem açúcar'));
  } finally {
    await fechar();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('personalizacao completa: troca nome, personalidade, corTema e modeloGemini', async () => {
  const dir = criarDirTemp();
  const repo = new RepositorioAssistente(dir);
  const mockAi = criarMockGemini({
    fala: 'Às suas ordens, Moisés.',
    expressao: 'focado',
    acoesCelular: [{ tipo: 'lanterna', alvo: 'ligar' }],
  });

  const { server, fechar } = criarServidorAssistente({
    repo,
    pastaWeb: path.resolve('public'),
    clienteGemini: mockAi,
    token: '',
    intervaloSchedulerMs: 0,
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const cfgResp = await (
      await fetch(`${baseUrl}/api/config`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          nomeAssistente: 'Jarvis',
          personalidade: 'profissional',
          corTema: 'roxo',
          modeloGemini: 'gemini-3.5-flash',
        }),
      })
    ).json();

    assert.equal(cfgResp.config.nomeAssistente, 'Jarvis');
    assert.equal(cfgResp.config.personalidade, 'profissional');
    assert.equal(cfgResp.config.corTema, 'roxo');
    assert.equal(cfgResp.config.modeloGemini, 'gemini-3.5-flash');

    const convResp = await (
      await fetch(`${baseUrl}/api/conversar`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ texto: 'Liga a lanterna' }),
      })
    ).json();

    assert.equal(convResp.resposta.modelo, 'gemini-3.5-flash');
    assert.equal(convResp.resposta.acoes.acoesCelular[0].tipo, 'lanterna');
    const chamadaConv = mockAi.chamadas.find((c) => c.config?.systemInstruction?.includes('Você é Jarvis'));
    assert.ok(chamadaConv);
    assert.match(chamadaConv.config.systemInstruction, /executiv[oa]/i);
  } finally {
    await fechar();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('fallback automatico quando modelo Gemini principal retorna 503 UNAVAILABLE', async () => {
  const dir = criarDirTemp();
  const repo = new RepositorioAssistente(dir);
  const modelosTentados = [];

  const mockAi503 = {
    models: {
      async generateContent(params) {
        modelosTentados.push(params.model);
        if (params.model === 'gemini-3.5-flash-lite') {
          throw new Error('{"error":{"code":503,"message":"high demand","status":"UNAVAILABLE"}}');
        }
        return { text: JSON.stringify({ fala: 'Respondido pelo modelo reserva!', expressao: 'feliz' }) };
      },
    },
  };

  try {
    const res = await conversarComAssistente({
      repo,
      texto: 'Oi tudo bem?',
      clienteGemini: mockAi503,
    });
    assert.equal(res.fala, 'Respondido pelo modelo reserva!');
    assert.equal(res.modelo, 'gemini-3.5-flash');
    assert.equal(modelosTentados[0], 'gemini-3.5-flash-lite');
    assert.equal(modelosTentados[1], 'gemini-3.5-flash');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('acoesCelular suportam ligar por nome de contato e atender/desligar ligacao', async () => {
  const dir = criarDirTemp();
  const repo = new RepositorioAssistente(dir);
  const mockAi = criarMockGemini({
    fala: 'Ligando para a Juliana agora.',
    expressao: 'feliz',
    acoesCelular: [
      { tipo: 'ligar', alvo: 'Juliana' },
      { tipo: 'atender_ligacao', alvo: 'chamada' },
    ],
  });

  try {
    const res = await conversarComAssistente({
      repo,
      texto: 'Liga para a Juliana',
      clienteGemini: mockAi,
    });
    assert.equal(res.acoes.acoesCelular[0].tipo, 'ligar');
    assert.equal(res.acoes.acoesCelular[0].alvo, 'Juliana');
    assert.equal(res.acoes.acoesCelular[1].tipo, 'atender_ligacao');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('notificacoes no WhatsApp para outro numero via fila do bot e CallMeBot', async () => {
  const dir = criarDirTemp();
  const dirBot = criarDirTemp();
  const repo = new RepositorioAssistente(dir, { pastaWhatsApp: dirBot });

  const mockAi = criarMockGemini({
    fala: 'Enviei o recado pro seu outro WhatsApp.',
    expressao: 'feliz',
    enviarZapParaMim: { mensagem: 'Lembrete: comprar café na volta!' },
  });

  const chamadasFetch = [];
  const mockFetch = async (url) => {
    chamadasFetch.push(url);
    return { ok: true, status: 200 };
  };

  const { server, fechar } = criarServidorAssistente({
    repo,
    pastaWeb: path.resolve('public'),
    clienteGemini: mockAi,
    token: '',
    intervaloSchedulerMs: 0,
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const cfgResp = await (
      await fetch(`${baseUrl}/api/config`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          whatsappNumeroDestino: '5562999887766',
          notificarWhatsAppAutomatico: true,
        }),
      })
    ).json();
    assert.equal(cfgResp.config.whatsappNumeroDestino, '5562999887766');

    const testZap = await (
      await fetch(`${baseUrl}/api/whatsapp/testar`, { method: 'POST' })
    ).json();
    assert.equal(testZap.ok ?? testZap.enviado, true);
    assert.equal(testZap.viaBot, true);
    assert.equal(testZap.numeroDestino, '5562999887766');

    const filaPath = path.join(dirBot, 'fila_notificacoes_aura.json');
    const fila = JSON.parse(fs.readFileSync(filaPath, 'utf8'));
    assert.equal(fila.length, 1);
    assert.equal(fila[0].numeroDestino, '5562999887766');
    assert.match(fila[0].texto, /Teste da Aura/);

    const { enviarNotificacaoWhatsApp } = await import('../src/whatsappNotify.js');
    repo.atualizarConfig({ callmebotApiKey: 'key123' });
    const resCallMe = await enviarNotificacaoWhatsApp({
      repo,
      titulo: 'Aviso CallMeBot',
      texto: 'Oi do outro número',
      fetchImpl: mockFetch,
    });
    assert.equal(resCallMe.viaCallMeBot, true);
    assert.ok(chamadasFetch[0].includes('phone=5562999887766') && chamadasFetch[0].includes('apikey=key123'));
  } finally {
    await fechar();
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(dirBot, { recursive: true, force: true });
  }
});
