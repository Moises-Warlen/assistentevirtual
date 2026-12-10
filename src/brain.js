import { GoogleGenAI, Type } from '@google/genai';
import {
  MODELO_GEMINI,
  MODELOS_RESERVA_GEMINI,
  obterGeminiApiKey,
  obterPeriodoDoDia,
} from './config.js';
import { pesquisarNaWeb } from './websearch.js';
import {
  extrairAprendizadoSobreUsuario,
  formatarPerfilAprendidoParaPrompt,
} from './learning.js';
import { enviarNotificacaoWhatsApp } from './whatsappNotify.js';

let aiClientPadrao = null;
function obterClientePadrao() {
  if (!aiClientPadrao) {
    aiClientPadrao = new GoogleGenAI({ apiKey: obterGeminiApiKey() });
  }
  return aiClientPadrao;
}

export const SCHEMA_ASSISTENTE = {
  type: Type.OBJECT,
  properties: {
    fala: {
      type: Type.STRING,
      description:
        'Resposta natural, direta e amigável em português do Brasil, otimizada para ser FALADA em voz alta (sem asteriscos, sem listas em markdown, frases curtas e humanas).',
    },
    expressao: {
      type: Type.STRING,
      enum: ['neutro', 'feliz', 'pensando', 'surpreso', 'alerta', 'carinhoso', 'focado'],
      description: 'Expressão facial da carinha no celular durante a resposta.',
    },
    transcricaoUsuario: {
      type: Type.STRING,
      description: 'Se recebeu áudio do usuário, escreva exatamente o que ele disse; senão vazio.',
    },
    novosLembretes: {
      type: Type.ARRAY,
      description:
        'Novos lembretes, alarmes, compromissos, tarefas ou contas a pagar mencionados pelo usuário para agendar automaticamente.',
      items: {
        type: Type.OBJECT,
        properties: {
          titulo: { type: Type.STRING, description: 'Título curto e claro do lembrete.' },
          dataHoraISO: {
            type: Type.STRING,
            description:
              'Data e hora exatas em ISO 8601 com fuso horário (ex: 2026-12-08T15:30:00-03:00), calculada a partir da data/hora atual. Deixe vazio se não houver horário definido.',
          },
          recorrencia: {
            type: Type.STRING,
            enum: ['nenhuma', 'diario', 'semanal', 'mensal'],
            description: 'Periodicidade se for recorrente, senão "nenhuma".',
          },
          observacao: { type: Type.STRING, description: 'Detalhe adicional curto, se houver.' },
        },
        required: ['titulo'],
      },
    },
    editarLembretes: {
      type: Type.ARRAY,
      description: 'Lembretes existentes que o usuário pediu para remarcar horário, adiar ou mudar o título.',
      items: {
        type: Type.OBJECT,
        properties: {
          id: { type: Type.STRING, description: 'ID exato do lembrete existente.' },
          titulo: { type: Type.STRING },
          dataHoraISO: { type: Type.STRING },
          recorrencia: { type: Type.STRING, enum: ['nenhuma', 'diario', 'semanal', 'mensal'] },
        },
        required: ['id'],
      },
    },
    concluirLembretesIds: {
      type: Type.ARRAY,
      description: 'IDs de lembretes pendentes que o usuário disse que já fez/concluiu/pagou.',
      items: { type: Type.STRING },
    },
    novasMemorias: {
      type: Type.ARRAY,
      description:
        'Fatos novos e importantes sobre o usuário, onde guardou algo, rotina, pessoas ou preferências para nunca esquecer.',
      items: {
        type: Type.OBJECT,
        properties: {
          categoria: {
            type: Type.STRING,
            enum: ['rotina', 'lugar_objeto', 'pessoa', 'preferencia', 'trabalho', 'saude', 'financas', 'geral'],
          },
          fato: { type: Type.STRING, description: 'Fato objetivo e curto para lembrar no futuro.' },
        },
        required: ['categoria', 'fato'],
      },
    },
    atualizarMemorias: {
      type: Type.ARRAY,
      description:
        'Use quando o usuário corrigir ou atualizar uma memória existente (ex: corrigir o nome de alguém ou onde um objeto está agora).',
      items: {
        type: Type.OBJECT,
        properties: {
          id: { type: Type.STRING, description: 'ID exato da memória que deve ser corrigida.' },
          categoria: {
            type: Type.STRING,
            enum: ['rotina', 'lugar_objeto', 'pessoa', 'preferencia', 'trabalho', 'saude', 'financas', 'geral'],
          },
          fato: { type: Type.STRING, description: 'Novo texto corrigido da memória.' },
        },
        required: ['id', 'fato'],
      },
    },
    removerMemoriasIds: {
      type: Type.ARRAY,
      description: 'IDs de memórias antigas que o usuário pediu para esquecer ou que ficaram obsoletas.',
      items: { type: Type.STRING },
    },
    acoesCelular: {
      type: Type.ARRAY,
      description:
        'Ações para executar no celular Android do usuário quando ele pedir (abrir apps, WhatsApp, ligar, YouTube, Maps, alarme, timer, SMS, lanterna, controle de tela/sistema).',
      items: {
        type: Type.OBJECT,
        properties: {
          tipo: {
            type: Type.STRING,
            enum: [
              'abrir_app',
              'abrir_whatsapp',
              'ligar',
              'atender_ligacao',
              'desligar_ligacao',
              'pesquisar_google',
              'tocar_youtube',
              'navegar_maps',
              'definir_alarme',
              'definir_timer',
              'enviar_sms',
              'lanterna',
              'controle_sistema',
            ],
          },
          alvo: {
            type: Type.STRING,
            description:
              'Nome do app/contato/número/destino/busca, "ligar"|"desligar" para lanterna, ou para controle_sistema: "voltar"|"home"|"recentes"|"notificacoes"|"rolar_baixo"|"rolar_cima"|"bloquear_tela"|"ler_tela"|"clicar_texto".',
          },
          mensagem: {
            type: Type.STRING,
            description: 'Texto da mensagem (WhatsApp/SMS), título (alarme/timer) ou texto exato do botão em clicar_texto.',
          },
          hora: { type: Type.INTEGER },
          minuto: { type: Type.INTEGER },
          segundos: { type: Type.INTEGER, description: 'Duração total em segundos para definir_timer.' },
        },
        required: ['tipo', 'alvo'],
      },
    },
    acoesGoogle: {
      type: Type.OBJECT,
      description: 'Ações diretas no Google Agenda, Gmail, Drive ou busca na Web.',
      properties: {
        criarEventoAgenda: {
          type: Type.OBJECT,
          properties: {
            titulo: { type: Type.STRING },
            inicioISO: { type: Type.STRING },
            fimISO: { type: Type.STRING },
            descricao: { type: Type.STRING },
          },
          required: ['titulo', 'inicioISO'],
        },
        enviarEmail: {
          type: Type.OBJECT,
          properties: {
            para: { type: Type.STRING },
            assunto: { type: Type.STRING },
            corpo: { type: Type.STRING },
          },
          required: ['para', 'assunto', 'corpo'],
        },
        buscarEmailQuery: { type: Type.STRING, description: 'Termo de busca no Gmail se precisar procurar e-mails específicos.' },
        buscarDriveQuery: { type: Type.STRING, description: 'Nome ou termo de arquivo no Google Drive se precisar localizar um documento.' },
        pesquisarWebQuery: { type: Type.STRING, description: 'Termo curto para buscar na internet caso o usuário pergunte algo atual da web.' },
      },
    },
    enviarZapParaMim: {
      type: Type.OBJECT,
      description: 'Use quando o usuário pedir explicitamente para enviar um aviso, resumo ou lembrete para o WhatsApp dele agora.',
      properties: {
        mensagem: { type: Type.STRING, description: 'Texto curto e claro para enviar ao WhatsApp do usuário.' },
      },
      required: ['mensagem'],
    },
  },
  required: ['fala', 'expressao'],
};

export const SCHEMA_ESCUTA_AMBIENTE = {
  type: Type.OBJECT,
  properties: {
    relevante: {
      type: Type.BOOLEAN,
      description: 'true somente se houver compromisso, tarefa, lembrete, fato útil ou alerta importante.',
    },
    resumoCurto: {
      type: Type.STRING,
      description: 'Resumo em 1 frase do que foi captado (vazio se irrelevante).',
    },
    urgenteFalarAgora: {
      type: Type.BOOLEAN,
      description: 'true apenas se o usuário falou diretamente com o assistente ou se for algo urgente.',
    },
    falaSeUrgente: {
      type: Type.STRING,
      description: 'Resposta curta para falar em voz alta se urgenteFalarAgora=true.',
    },
    novosLembretes: SCHEMA_ASSISTENTE.properties.novosLembretes,
    novasMemorias: SCHEMA_ASSISTENTE.properties.novasMemorias,
  },
  required: ['relevante', 'resumoCurto', 'urgenteFalarAgora'],
};

function formatarDataHoraLocalComFuso(data = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  const ano = data.getFullYear();
  const mes = pad(data.getMonth() + 1);
  const dia = pad(data.getDate());
  const hora = pad(data.getHours());
  const min = pad(data.getMinutes());
  const seg = pad(data.getSeconds());

  const offsetMin = -data.getTimezoneOffset();
  const sinal = offsetMin >= 0 ? '+' : '-';
  const absMin = Math.abs(offsetMin);
  const offH = pad(Math.floor(absMin / 60));
  const offM = pad(absMin % 60);

  const diasSemana = ['domingo', 'segunda-feira', 'terça-feira', 'quarta-feira', 'quinta-feira', 'sexta-feira', 'sábado'];
  return {
    isoLocal: `${ano}-${mes}-${dia}T${hora}:${min}:${seg}${sinal}${offH}:${offM}`,
    legivel: `${diasSemana[data.getDay()]}, ${dia}/${mes}/${ano} às ${hora}:${min}`,
    fuso: `${sinal}${offH}:${offM}`,
  };
}

function montarBlocoContexto(repo, agora = new Date(), googleCtx = null) {
  const tempo = formatarDataHoraLocalComFuso(agora);
  const periodo = obterPeriodoDoDia(agora);
  const sobreMim = repo.carregarPerfilPessoal();
  const whats = repo.carregarContextoWhatsAppSomenteLeitura();

  const lembretesPendentes = repo.listarLembretes({ incluirConcluidos: false }).slice(0, 25);
  const memorias = repo.listarMemorias().slice(0, 40);
  const diario = repo.listarDiario(10);
  const smsLista = repo.listarSms(12);
  const notifsLista = repo.listarNotificacoesAndroid(15);
  const historico = repo.obterConversasRecentes(14);

  const linhasLembretes = lembretesPendentes.length
    ? lembretesPendentes
        .map((l) => {
          const dt = l.dataHoraISO
            ? new Date(l.dataHoraISO).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })
            : 'sem horário';
          const rec = l.recorrencia && l.recorrencia !== 'nenhuma' ? ` [${l.recorrencia}]` : '';
          return `- [${l.id}] ${l.titulo} (${dt}${rec})${l.observacao ? ` — ${l.observacao}` : ''}`;
        })
        .join('\n')
    : '(nenhum lembrete pendente)';

  const linhasMemorias = memorias.length
    ? memorias.map((m) => `- [${m.id}] (${m.categoria}) ${m.fato}`).join('\n')
    : '(nenhuma memória salva ainda)';

  const linhasDiario = diario.length
    ? diario
        .map((d) => {
          const h = new Date(d.criadoEm).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
          return `- (${h} | ${d.fonte}) ${d.resumo}`;
        })
        .join('\n')
    : '(nada registrado no diário hoje)';

  const linhasSms = smsLista.length
    ? smsLista
        .map((s) => {
          const h = new Date(s.criadoEm).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
          return `- (${h}) De ${s.remetente}: "${s.texto}"`;
        })
        .join('\n')
    : '';

  const linhasNotifs = notifsLista.length
    ? notifsLista
        .map((n) => {
          const h = new Date(n.criadoEm).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
          return `- (${h} | ${n.app}) ${n.titulo ? `${n.titulo}: ` : ''}${n.texto}`;
        })
        .join('\n')
    : '';

  const linhasHistorico = historico.length
    ? historico.map((h) => `${h.papel === 'usuario' ? 'Moisés' : repo.config.nomeAssistente}: ${h.texto}`).join('\n')
    : '(início de conversa)';

  const linhasAgendaGoogle = googleCtx?.eventos?.length
    ? googleCtx.eventos
        .map((ev) => `- ${ev.titulo} (${ev.inicio ? new Date(ev.inicio).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }) : 'dia todo'})${ev.local ? ` — ${ev.local}` : ''}`)
        .join('\n')
    : '';

  const linhasGmail = googleCtx?.emails?.length
    ? googleCtx.emails.map((e) => `- De: ${e.de} | Assunto: ${e.assunto} | "${e.trecho}"`).join('\n')
    : '';

  const linhasDrive = googleCtx?.arquivos?.length
    ? googleCtx.arquivos.map((f) => `- ${f.nome} (${f.tipo})`).join('\n')
    : '';

  const perfilAprendidoTexto = formatarPerfilAprendidoParaPrompt(repo.perfilAprendido);

  return {
    tempo,
    texto: [
      `DATA E HORA ATUAL: ${tempo.legivel} | ISO: ${tempo.isoLocal} | Período: ${periodo}`,
      `NOME DO ASSISTENTE: ${repo.config.nomeAssistente}`,
      sobreMim ? `\nSOBRE O MOISÉS (ficha pessoal):\n${sobreMim}` : '',
      perfilAprendidoTexto ? `\nTUDO QUE VOCÊ JÁ APRENDEU SOBRE O MOISÉS:\n${perfilAprendidoTexto}` : '',
      `\nLEMBRETES PENDENTES DO MOISÉS:\n${linhasLembretes}`,
      `\nMEMÓRIAS PESSOAIS SALVAS:\n${linhasMemorias}`,
      linhasAgendaGoogle ? `\nGOOGLE AGENDA (PRÓXIMOS COMPROMISSOS):\n${linhasAgendaGoogle}` : '',
      linhasGmail ? `\nGMAIL (ÚLTIMOS E-MAILS):\n${linhasGmail}` : '',
      linhasDrive ? `\nGOOGLE DRIVE (ARQUIVOS RECENTES):\n${linhasDrive}` : '',
      whats.conectado && whats.contatos.length
        ? `\nCONTATOS DO MOISÉS (leitura do bot de WhatsApp):\n- ${whats.contatos.join('\n- ')}`
        : '',
      whats.conectado && whats.pendencias.length
        ? `\nPENDÊNCIAS E FATOS DOS CONTATOS (WhatsApp):\n${whats.pendencias.join('\n')}`
        : '',
      whats.conectado && whats.recentes.length
        ? `\nÚLTIMAS MENSAGENS RECENTES DO WHATSAPP (somente leitura):\n${whats.recentes.join('\n')}`
        : '',
      linhasNotifs ? `\nNOTIFICAÇÕES RECEBIDAS DO ANDROID (WhatsApp/Apps):\n${linhasNotifs}` : '',
      linhasSms ? `\nSMS RECEBIDOS NO CELULAR:\n${linhasSms}` : '',
      `\nCAPTURAS RECENTES DO AMBIENTE / NOTIFICAÇÕES:\n${linhasDiario}`,
      `\nCONVERSA RECENTE ENTRE VOCÊS:\n${linhasHistorico}`,
    ]
      .filter(Boolean)
      .join('\n'),
  };
}

async function chamarGeminiComReserva({ cliente, contents, systemInstruction, schema, modeloPreferido = '' }) {
  const ai = cliente || obterClientePadrao();
  const modelos = [modeloPreferido, MODELO_GEMINI, ...MODELOS_RESERVA_GEMINI].filter(
    (m, i, arr) => m && arr.indexOf(m) === i
  );

  let ultimoErro = null;
  const tentativas = [...modelos];
  let esperouRetry = false;

  for (let i = 0; i < tentativas.length; i++) {
    const modelo = tentativas[i];
    try {
      const resp = await ai.models.generateContent({
        model: modelo,
        contents,
        config: {
          systemInstruction,
          responseMimeType: 'application/json',
          responseSchema: schema,
          temperature: 0.4,
        },
      });
      const txt = typeof resp?.text === 'string' ? resp.text : resp?.candidates?.[0]?.content?.parts?.[0]?.text || '';
      const parsed = JSON.parse(txt);
      return { dados: parsed, modelo };
    } catch (erro) {
      ultimoErro = erro;
      const msg = String(erro?.message || erro || '');
      const status = Number(erro?.status || erro?.code || 0);
      const recuperavel =
        status === 503 ||
        status === 429 ||
        status === 404 ||
        /503|429|404|overloaded|unavailable|high demand|quota|RESOURCE_EXHAUSTED/i.test(msg);
      if (!recuperavel) break;

      if (!esperouRetry && i === tentativas.length - 1 && /503|overloaded|unavailable|high demand/i.test(msg)) {
        esperouRetry = true;
        await new Promise((r) => setTimeout(r, 900));
        tentativas.push(...modelos.slice(0, 2));
      }
    }
  }
  throw ultimoErro || new Error('Falha ao consultar o Gemini.');
}

function aplicarAcoesAutomaticas(repo, dados, origem = 'conversa') {
  const lembretesCriados = [];
  const lembretesEditados = [];
  const lembretesConcluidos = [];
  const memoriasSalvas = [];
  const memoriasAtualizadas = [];
  const memoriasRemovidas = [];

  if (Array.isArray(dados?.novosLembretes)) {
    for (const l of dados.novosLembretes) {
      const salvo = repo.adicionarLembrete({
        titulo: l?.titulo,
        dataHoraISO: l?.dataHoraISO || null,
        recorrencia: l?.recorrencia || 'nenhuma',
        observacao: l?.observacao || '',
        origem,
      });
      if (salvo) lembretesCriados.push(salvo);
    }
  }

  if (Array.isArray(dados?.editarLembretes)) {
    for (const l of dados.editarLembretes) {
      if (!l?.id) continue;
      const editado = repo.atualizarLembrete(l.id, {
        titulo: l.titulo,
        dataHoraISO: l.dataHoraISO,
        recorrencia: l.recorrencia,
      });
      if (editado) lembretesEditados.push(editado);
    }
  }

  if (Array.isArray(dados?.concluirLembretesIds)) {
    for (const id of dados.concluirLembretesIds) {
      const feito = repo.concluirLembrete(id, true);
      if (feito) lembretesConcluidos.push(feito);
    }
  }

  if (Array.isArray(dados?.atualizarMemorias)) {
    for (const m of dados.atualizarMemorias) {
      if (!m?.id) continue;
      const att = repo.atualizarMemoria(m.id, {
        fato: m.fato,
        categoria: m.categoria,
      });
      if (att && !att.bloqueadoSensivel) memoriasAtualizadas.push(att);
    }
  }

  if (Array.isArray(dados?.novasMemorias)) {
    for (const m of dados.novasMemorias) {
      const salva = repo.adicionarMemoria({
        categoria: m?.categoria || 'geral',
        fato: m?.fato,
        origem,
      });
      if (salva && !salva.bloqueadoSensivel) memoriasSalvas.push(salva);
    }
  }

  if (Array.isArray(dados?.removerMemoriasIds)) {
    for (const id of dados.removerMemoriasIds) {
      if (repo.removerMemoria(id)) memoriasRemovidas.push(id);
    }
  }

  return {
    lembretesCriados,
    lembretesEditados,
    lembretesConcluidos,
    memoriasSalvas,
    memoriasAtualizadas,
    memoriasRemovidas,
  };
}

export async function conversarComAssistente({
  repo,
  texto = '',
  audioBase64 = '',
  audioMime = 'audio/webm',
  imagemBase64 = '',
  imagemMime = 'image/jpeg',
  agora = new Date(),
  clienteGemini = null,
  googleCliente = null,
  pesquisadorWeb = pesquisarNaWeb,
  enviarWhatsAppFn = enviarNotificacaoWhatsApp,
  aguardarAprendizado = false,
  onAprendizadoAtualizado = null,
}) {
  const textoLimpo = String(texto || '').trim();
  if (!textoLimpo && !audioBase64 && !imagemBase64) {
    throw new Error('Envie texto, áudio ou imagem para conversar.');
  }

  const googleConectado = Boolean(googleCliente?.estaConectado?.());
  const googleCtx = googleConectado ? await googleCliente.obterContextoRapido().catch(() => null) : null;
  const contexto = montarBlocoContexto(repo, agora, googleCtx);

  const estiloPersonalidade = {
    amigavel: '1. Fale como um parceiro próximo, calmo, prestativo e natural em português do Brasil.',
    profissional: '1. Fale de forma objetiva, educada, executiva e direta ao ponto em português do Brasil.',
    divertido: '1. Fale com bom humor, energia leve e jeito descontraído de amigo próximo em português do Brasil, sem enrolação.',
    carinhoso: '1. Fale de modo muito atencioso, acolhedor, gentil e cuidadoso com o bem-estar do Moisés em português do Brasil.',
  }[repo.config.personalidade] || '1. Fale como um parceiro próximo, calmo, prestativo e natural em português do Brasil.';

  const systemInstruction = [
    `Você é ${repo.config.nomeAssistente}, o assistente pessoal completo do Moisés no celular Android.`,
    'Seu papel é ajudar no dia a dia, lembrar de compromissos, alarmes, tarefas, controlar o celular e gerenciar sua Agenda, Gmail, Drive e mensagens.',
    'REGRAS IMPORTANTES:',
    estiloPersonalidade,
    '2. Sua resposta no campo "fala" será LIDA EM VOZ ALTA no celular. Portanto: seja objetivo (1 a 4 frases curtas), sem markdown, sem asteriscos, sem emojis soltos e sem listas numeradas robóticas.',
    `3. AGENDAMENTO PRECISO: Quando o Moisés pedir lembrete, alarme ou compromisso (ou responder apenas um horário/detalhe a uma pergunta sua da conversa recente, como "15:28" ou "daqui a 10 minutos"), SEMPRE crie o item em "novosLembretes" calculando "dataHoraISO" com precisão a partir de ${contexto.tempo.isoLocal} (fuso ${contexto.tempo.fuso}). Se ele quiser remarcar algo existente, use "editarLembretes".`,
    '4. MEMÓRIA E CORREÇÕES: Quando ele contar onde guardou algo, um hábito ou preferência (nunca senhas/CPF/cartão), salve em "novasMemorias". Se ele corrigir um dado já salvo em MEMÓRIAS PESSOAIS SALVAS, use "atualizarMemorias" com o ID exato em vez de duplicar.',
    '5. CONCLUSÃO: Quando ele disser que já fez algo listado em LEMBRETES PENDENTES, coloque o ID exato em "concluirLembretesIds".',
    '6. CONTROLAR TUDO NO CELULAR ("acoesCelular"): Quando pedir para abrir app ("abrir_app"), mandar WhatsApp ("abrir_whatsapp"), ligar para número ou nome do contato ("ligar"), atender chamada ("atender_ligacao"), desligar/recusar chamada ("desligar_ligacao"), buscar no Google ("pesquisar_google"), tocar música/vídeo no YouTube ("tocar_youtube"), traçar rota no GPS/Maps ("navegar_maps"), criar alarme ("definir_alarme"), timer/contagem regressiva ("definir_timer" com "segundos"), enviar SMS ("enviar_sms"), ligar/desligar lanterna ("lanterna" com alvo "ligar"/"desligar"), ou controlar a tela/sistema ("controle_sistema" com alvo "voltar", "home", "recentes", "notificacoes", "rolar_baixo", "rolar_cima", "bloquear_tela", "ler_tela" ou "clicar_texto" com "mensagem"), preencha "acoesCelular".',
    googleConectado
      ? '7. CONTA GOOGLE CONECTADA (Agenda, Gmail, Drive): Você TEM acesso real! Pode ler eventos/e-mails/arquivos acima, criar eventos em "acoesGoogle.criarEventoAgenda", enviar e-mail em "acoesGoogle.enviarEmail", ou preencher "buscarEmailQuery" / "buscarDriveQuery" para consultar algo específico.'
      : '7. CONTA GOOGLE NÃO CONECTADA: Se ele pedir para ler e-mails do Gmail, Google Agenda ou Google Drive e não houver dados acima, explique brevemente que basta conectar a conta Google na aba Ajustes (e para buscas gerais na internet, use "acoesGoogle.pesquisarWebQuery").',
    '8. CÂMERA E WHATSAPP/SMS: Se receber imagem, responda ao que está vendo. Sobre WhatsApp/SMS, responda com base em NOTIFICAÇÕES RECEBIDAS DO ANDROID, SMS RECEBIDOS e BOT DE WHATSAPP acima; se ainda estiver vazio, explique que precisa liberar "Ler notificações" em Permissões ou abrir o WhatsApp para ler a tela.',
    '',
    contexto.texto,
  ].join('\n');

  const parts = [];
  if (imagemBase64) {
    parts.push({
      inlineData: {
        mimeType: imagemMime || 'image/jpeg',
        data: imagemBase64.replace(/^data:[^;]+;base64,/, ''),
      },
    });
  }
  if (audioBase64) {
    parts.push({
      inlineData: {
        mimeType: audioMime || 'audio/webm',
        data: audioBase64.replace(/^data:[^;]+;base64,/, ''),
      },
    });
  }
  if (textoLimpo) {
    parts.push({ text: textoLimpo });
  } else if (audioBase64 && imagemBase64) {
    parts.push({ text: 'Ouça o áudio do Moisés e olhe a imagem da câmera para responder.' });
  } else if (audioBase64) {
    parts.push({ text: 'Ouça o áudio do Moisés, transcreva no campo transcricaoUsuario e responda.' });
  } else if (imagemBase64) {
    parts.push({ text: 'Olhe esta imagem que o Moisés mostrou pela câmera e diga o que vê ou como pode ajudar.' });
  }

  const modeloPreferido = repo.config.modeloGemini || MODELO_GEMINI;
  let { dados, modelo } = await chamarGeminiComReserva({
    cliente: clienteGemini,
    contents: [{ role: 'user', parts }],
    systemInstruction,
    schema: SCHEMA_ASSISTENTE,
    modeloPreferido,
  });

  // Executa consultas extras (Gmail, Drive ou Web) se solicitadas para responder com dados reais
  const consultasExtras = [];
  const ag = dados?.acoesGoogle || {};
  if (googleConectado && ag.buscarEmailQuery) {
    try {
      const encontrados = await googleCliente.listarEmails({ query: ag.buscarEmailQuery, maxResults: 5 });
      consultasExtras.push(`RESULTADO DA BUSCA NO GMAIL ("${ag.buscarEmailQuery}"):\n${JSON.stringify(encontrados)}`);
    } catch (e) {
      consultasExtras.push(`ERRO AO BUSCAR NO GMAIL: ${e.message}`);
    }
  }
  if (googleConectado && ag.buscarDriveQuery) {
    try {
      const arquivos = await googleCliente.buscarArquivosDrive({ query: ag.buscarDriveQuery, maxResults: 6 });
      consultasExtras.push(`RESULTADO DA BUSCA NO GOOGLE DRIVE ("${ag.buscarDriveQuery}"):\n${JSON.stringify(arquivos)}`);
    } catch (e) {
      consultasExtras.push(`ERRO AO BUSCAR NO DRIVE: ${e.message}`);
    }
  }
  if (ag.pesquisarWebQuery && typeof pesquisadorWeb === 'function') {
    try {
      const webRes = await pesquisadorWeb(ag.pesquisarWebQuery);
      if (webRes?.resumo) {
        consultasExtras.push(`RESULTADO DA PESQUISA WEB ("${ag.pesquisarWebQuery}"):\n${webRes.resumo}`);
      }
    } catch {
      // ignora
    }
  }

  if (consultasExtras.length > 0) {
    const segundaChamada = await chamarGeminiComReserva({
      cliente: clienteGemini,
      contents: [
        {
          role: 'user',
          parts: [
            {
              text: `${textoLimpo || 'Responda ao pedido anterior'}\n\nDADOS REAIS ENCONTRADOS AGORA:\n${consultasExtras.join('\n\n')}\n\nAgora responda ao Moisés usando esses resultados reais.`,
            },
          ],
        },
      ],
      systemInstruction,
      schema: SCHEMA_ASSISTENTE,
      modeloPreferido,
    });
    dados = segundaChamada.dados;
    modelo = segundaChamada.modelo;
  }

  const falaFinal = String(dados?.fala || 'Pronto, anotei aqui pra você.').trim();
  const expressaoFinal = dados?.expressao || 'neutro';
  const textoUsuarioSalvo =
    textoLimpo ||
    String(dados?.transcricaoUsuario || '').trim() ||
    (imagemBase64 ? '[Mostrou pela câmera]' : '[Mensagem de voz]');

  repo.adicionarTurnoConversa({
    papel: 'usuario',
    texto: textoUsuarioSalvo,
    temImagem: Boolean(imagemBase64),
    temAudio: Boolean(audioBase64),
  });

  const acoes = aplicarAcoesAutomaticas(repo, dados, 'conversa');
  acoes.acoesCelular = Array.isArray(dados?.acoesCelular) ? dados.acoesCelular : [];
  acoes.googleExecutado = {};

  if (googleConectado && dados?.acoesGoogle?.criarEventoAgenda?.titulo) {
    try {
      acoes.googleExecutado.eventoAgenda = await googleCliente.criarEventoAgenda(dados.acoesGoogle.criarEventoAgenda);
    } catch (e) {
      acoes.googleExecutado.erroAgenda = e.message;
    }
  }
  if (googleConectado && dados?.acoesGoogle?.enviarEmail?.para) {
    try {
      acoes.googleExecutado.emailEnviado = await googleCliente.enviarEmail(dados.acoesGoogle.enviarEmail);
    } catch (e) {
      acoes.googleExecutado.erroEmail = e.message;
    }
  }
  if (dados?.enviarZapParaMim?.mensagem && typeof enviarWhatsAppFn === 'function') {
    try {
      acoes.whatsappNotificado = await enviarWhatsAppFn({
        repo,
        titulo: `💬 ${repo.config.nomeAssistente}`,
        texto: dados.enviarZapParaMim.mensagem,
        forcar: true,
      });
    } catch (e) {
      acoes.erroWhatsappNotif = e.message;
    }
  }

  repo.adicionarTurnoConversa({
    papel: 'assistente',
    texto: falaFinal,
    expressao: expressaoFinal,
  });

  // Auto-aprendizado contínuo sobre o Moisés em segundo plano
  const tarefaAprendizado = extrairAprendizadoSobreUsuario({
    textoUsuario: textoUsuarioSalvo,
    falaAssistente: falaFinal,
    repo,
    clienteGemini: clienteGemini || obterClientePadrao(),
  })
    .then((resApr) => {
      if (resApr?.alterou && typeof onAprendizadoAtualizado === 'function') {
        onAprendizadoAtualizado(resApr.perfil);
      }
      return resApr;
    })
    .catch(() => ({ alterou: false }));

  if (aguardarAprendizado) {
    await tarefaAprendizado;
  }

  return {
    fala: falaFinal,
    expressao: expressaoFinal,
    transcricaoUsuario: textoUsuarioSalvo,
    modelo,
    acoes,
  };
}

export async function processarEscutaAmbiente({
  repo,
  texto = '',
  audioBase64 = '',
  audioMime = 'audio/webm',
  fonte = 'escuta_ambiente',
  agora = new Date(),
  clienteGemini = null,
}) {
  const textoLimpo = String(texto || '').trim();
  if (!textoLimpo && !audioBase64) {
    return { relevante: false, resumoCurto: '', urgenteFalarAgora: false, acoes: {} };
  }

  const contexto = montarBlocoContexto(repo, agora);
  const systemInstruction = [
    `Você está em MODO DE MONITORAMENTO SILENCIOSO para o Moisés (assistente ${repo.config.nomeAssistente}).`,
    `Você recebeu um trecho captado de: ${fonte}.`,
    'Analise se existe algum compromisso, horário, tarefa, conta, recado importante ou fato útil para lembrar depois.',
    'Se for apenas conversa jogada fora, ruído ou propaganda/spam, marque relevante=false.',
    `Se houver compromisso ou lembrete, crie em novosLembretes usando a data/hora atual (${contexto.tempo.isoLocal}, fuso ${contexto.tempo.fuso}).`,
    'Só marque urgenteFalarAgora=true se chamarem diretamente pelo nome do assistente ou se for um alerta urgente real.',
    '',
    contexto.texto,
  ].join('\n');

  const parts = [];
  if (audioBase64) {
    parts.push({
      inlineData: {
        mimeType: audioMime || 'audio/webm',
        data: audioBase64.replace(/^data:[^;]+;base64,/, ''),
      },
    });
  }
  if (textoLimpo) {
    parts.push({ text: `[${fonte}] ${textoLimpo}` });
  } else {
    parts.push({ text: 'Analise este áudio ambiente captado em modo silencioso.' });
  }

  const { dados, modelo } = await chamarGeminiComReserva({
    cliente: clienteGemini,
    contents: [{ role: 'user', parts }],
    systemInstruction,
    schema: SCHEMA_ESCUTA_AMBIENTE,
  });

  let registroDiario = null;
  let acoes = {
    lembretesCriados: [],
    lembretesEditados: [],
    lembretesConcluidos: [],
    memoriasSalvas: [],
    memoriasAtualizadas: [],
    memoriasRemovidas: [],
  };

  if (dados?.relevante) {
    acoes = aplicarAcoesAutomaticas(repo, dados, fonte);
    if (dados.resumoCurto) {
      registroDiario = repo.registrarEventoAmbiente({
        tipo: fonte.includes('notificacao') ? 'notificacao' : 'escuta',
        fonte,
        resumo: dados.resumoCurto,
        detalhes: textoLimpo.slice(0, 300),
      });
    }
  }

  return {
    relevante: Boolean(dados?.relevante),
    resumoCurto: String(dados?.resumoCurto || '').trim(),
    urgenteFalarAgora: Boolean(dados?.urgenteFalarAgora),
    falaSeUrgente: String(dados?.falaSeUrgente || '').trim(),
    registroDiario,
    acoes,
    modelo,
  };
}

export async function gerarBriefingDia({ repo, agora = new Date(), clienteGemini = null, googleCliente = null }) {
  return conversarComAssistente({
    repo,
    texto:
      'Faça um resumo rápido e amigável do meu dia agora: diga os lembretes mais próximos, compromissos da agenda/e-mails importantes se houver, e se tem algo que eu não posso esquecer.',
    agora,
    clienteGemini,
    googleCliente,
  });
}
