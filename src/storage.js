import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {
  ARQUIVO_SOBRE_MIM,
  PASTA_DADOS_PADRAO,
  carregarSobreMim,
  escritaAtomicaArquivo,
  resolverPastaWhatsAppProjeto,
} from './config.js';
import { contemDadoSensivel, sanitizarTextoExterno } from './security.js';
import {
  CATEGORIAS_PERFIL,
  criarPerfilVazio,
  mesclarAprendizadoNoPerfil,
} from './learning.js';

const MAX_CONVERSA = 60;
const MAX_MEMORIAS = 250;
const MAX_LEMBRETES = 300;
const MAX_DIARIO = 120;
const MAX_SMS = 80;
const MAX_NOTIFICACOES_APP = 100;
const JANELA_ALERTA_PENDENTE_MS = 45 * 60 * 1000;

function gerarId(prefixo) {
  return `${prefixo}_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`;
}

function normalizarTextoComparacao(texto = '') {
  return String(texto)
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function lerJsonSeguro(caminho, fallback) {
  try {
    if (!fs.existsSync(caminho)) return fallback;
    const raw = fs.readFileSync(caminho, 'utf8');
    if (!raw.trim()) return fallback;
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

export class RepositorioAssistente {
  constructor(pastaDados = PASTA_DADOS_PADRAO, { pastaWhatsApp = undefined } = {}) {
    this.pastaDados = path.resolve(pastaDados);
    this.pastaWhatsApp = pastaWhatsApp !== undefined ? pastaWhatsApp : resolverPastaWhatsAppProjeto();
    this.arquivoLembretes = path.join(this.pastaDados, 'lembretes.json');
    this.arquivoMemorias = path.join(this.pastaDados, 'memorias_pessoais.json');
    this.arquivoConversas = path.join(this.pastaDados, 'conversas_assistente.json');
    this.arquivoDiario = path.join(this.pastaDados, 'diario_ambiente.json');
    this.arquivoSms = path.join(this.pastaDados, 'sms_recebidos.json');
    this.arquivoNotificacoes = path.join(this.pastaDados, 'notificacoes_android.json');
    this.arquivoPerfilAprendido = path.join(this.pastaDados, 'perfil_aprendido.json');
    this.arquivoConfig = path.join(this.pastaDados, 'config_assistente.json');

    this.lembretes = [];
    this.memorias = [];
    this.conversas = [];
    this.diario = [];
    this.sms = [];
    this.notificacoesAndroid = [];
    this.perfilAprendido = criarPerfilVazio();
    this.config = {
      nomeAssistente: 'Aura',
      personalidade: 'amigavel',
      corTema: 'azul',
      modeloGemini: 'gemini-3.5-flash-lite',
      vozNatural: 'pt-BR-FranciscaNeural',
      vozPreferida: '',
      velocidadeVoz: 1.05,
      tomVoz: 1.0,
      falarLembretesAutomatico: true,
      whatsappNumeroDestino: '',
      callmebotApiKey: '',
      notificarWhatsAppAutomatico: true,
    };

    this.carregar();
  }

  carregar() {
    if (!fs.existsSync(this.pastaDados)) {
      fs.mkdirSync(this.pastaDados, { recursive: true });
    }
    const lemb = lerJsonSeguro(this.arquivoLembretes, { itens: [] });
    const mem = lerJsonSeguro(this.arquivoMemorias, { itens: [] });
    const conv = lerJsonSeguro(this.arquivoConversas, { itens: [] });
    const diar = lerJsonSeguro(this.arquivoDiario, { itens: [] });
    const smsJson = lerJsonSeguro(this.arquivoSms, { itens: [] });
    const notifJson = lerJsonSeguro(this.arquivoNotificacoes, { itens: [] });
    const perfilJson = lerJsonSeguro(this.arquivoPerfilAprendido, null);
    const cfg = lerJsonSeguro(this.arquivoConfig, {});

    this.lembretes = Array.isArray(lemb?.itens) ? lemb.itens : [];
    this.memorias = Array.isArray(mem?.itens) ? mem.itens : [];
    this.conversas = Array.isArray(conv?.itens) ? conv.itens : [];
    this.diario = Array.isArray(diar?.itens) ? diar.itens : [];
    this.sms = Array.isArray(smsJson?.itens) ? smsJson.itens : [];
    this.notificacoesAndroid = Array.isArray(notifJson?.itens) ? notifJson.itens : [];
    this.perfilAprendido = perfilJson && typeof perfilJson === 'object'
      ? { ...criarPerfilVazio(), ...perfilJson }
      : criarPerfilVazio();
    this.config = { ...this.config, ...(cfg && typeof cfg === 'object' ? cfg : {}) };
  }

  salvarLembretes() {
    escritaAtomicaArquivo(
      this.arquivoLembretes,
      JSON.stringify({ versao: 1, atualizadoEm: new Date().toISOString(), itens: this.lembretes }, null, 2)
    );
  }

  salvarMemorias() {
    escritaAtomicaArquivo(
      this.arquivoMemorias,
      JSON.stringify({ versao: 1, atualizadoEm: new Date().toISOString(), itens: this.memorias }, null, 2)
    );
  }

  salvarConversas() {
    escritaAtomicaArquivo(
      this.arquivoConversas,
      JSON.stringify({ versao: 1, atualizadoEm: new Date().toISOString(), itens: this.conversas }, null, 2)
    );
  }

  salvarDiario() {
    escritaAtomicaArquivo(
      this.arquivoDiario,
      JSON.stringify({ versao: 1, atualizadoEm: new Date().toISOString(), itens: this.diario }, null, 2)
    );
  }

  salvarSms() {
    escritaAtomicaArquivo(
      this.arquivoSms,
      JSON.stringify({ versao: 1, atualizadoEm: new Date().toISOString(), itens: this.sms }, null, 2)
    );
  }

  salvarNotificacoesAndroid() {
    escritaAtomicaArquivo(
      this.arquivoNotificacoes,
      JSON.stringify({ versao: 1, atualizadoEm: new Date().toISOString(), itens: this.notificacoesAndroid }, null, 2)
    );
  }

  salvarConfig() {
    escritaAtomicaArquivo(this.arquivoConfig, JSON.stringify(this.config, null, 2));
  }

  obterOuCriarTokenSessao() {
    if (!this.config.tokenAcesso) {
      this.config.tokenAcesso = crypto.randomBytes(12).toString('hex');
      this.salvarConfig();
    }
    return this.config.tokenAcesso;
  }

  atualizarConfig(parcial = {}) {
    const permitido = {};
    if (typeof parcial.nomeAssistente === 'string' && parcial.nomeAssistente.trim()) {
      permitido.nomeAssistente = parcial.nomeAssistente.trim().slice(0, 32);
    }
    if (['amigavel', 'profissional', 'divertido', 'carinhoso'].includes(parcial.personalidade)) {
      permitido.personalidade = parcial.personalidade;
    }
    if (['azul', 'roxo', 'verde', 'dourado', 'rosa'].includes(parcial.corTema)) {
      permitido.corTema = parcial.corTema;
    }
    if (['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite', 'gemini-3.5-flash'].includes(parcial.modeloGemini)) {
      permitido.modeloGemini = parcial.modeloGemini;
    }
    if (typeof parcial.vozNatural === 'string') {
      permitido.vozNatural = parcial.vozNatural.trim().slice(0, 80);
    }
    if (typeof parcial.vozPreferida === 'string') {
      permitido.vozPreferida = parcial.vozPreferida.trim().slice(0, 120);
    }
    if (typeof parcial.velocidadeVoz === 'number' && parcial.velocidadeVoz >= 0.6 && parcial.velocidadeVoz <= 1.8) {
      permitido.velocidadeVoz = Number(parcial.velocidadeVoz.toFixed(2));
    }
    if (typeof parcial.tomVoz === 'number' && parcial.tomVoz >= 0.6 && parcial.tomVoz <= 1.6) {
      permitido.tomVoz = Number(parcial.tomVoz.toFixed(2));
    }
    if (typeof parcial.falarLembretesAutomatico === 'boolean') {
      permitido.falarLembretesAutomatico = parcial.falarLembretesAutomatico;
    }
    if (typeof parcial.whatsappNumeroDestino === 'string') {
      permitido.whatsappNumeroDestino = parcial.whatsappNumeroDestino.replace(/\D/g, '').slice(0, 18);
    }
    if (typeof parcial.callmebotApiKey === 'string') {
      permitido.callmebotApiKey = parcial.callmebotApiKey.trim().slice(0, 80);
    }
    if (typeof parcial.notificarWhatsAppAutomatico === 'boolean') {
      permitido.notificarWhatsAppAutomatico = parcial.notificarWhatsAppAutomatico;
    }
    this.config = { ...this.config, ...permitido };
    this.salvarConfig();
    return this.config;
  }

  // ==================== LEMBRETES ====================

  adicionarLembrete({ titulo, dataHoraISO = null, recorrencia = 'nenhuma', observacao = '', origem = 'conversa' }) {
    const tituloLimpo = String(titulo || '').trim().slice(0, 200);
    if (!tituloLimpo) return null;

    let isoValido = null;
    if (dataHoraISO) {
      const dt = new Date(dataHoraISO);
      if (!Number.isNaN(dt.getTime())) {
        isoValido = dt.toISOString();
      }
    }

    const recValida = ['nenhuma', 'diario', 'semanal', 'mensal'].includes(recorrencia) ? recorrencia : 'nenhuma';
    const normNovo = normalizarTextoComparacao(tituloLimpo);

    const existente = this.lembretes.find(
      (l) =>
        !l.concluido &&
        normalizarTextoComparacao(l.titulo) === normNovo &&
        (!isoValido || !l.dataHoraISO || Math.abs(new Date(l.dataHoraISO) - new Date(isoValido)) < 10 * 60 * 1000)
    );
    if (existente) {
      if (isoValido && !existente.dataHoraISO) {
        existente.dataHoraISO = isoValido;
        existente.notificadoEm = null;
        existente.dispensadoEm = null;
        this.salvarLembretes();
      }
      return existente;
    }

    const novo = {
      id: gerarId('lem'),
      titulo: tituloLimpo,
      dataHoraISO: isoValido,
      recorrencia: recValida,
      observacao: String(observacao || '').trim().slice(0, 300),
      origem,
      concluido: false,
      notificadoEm: null,
      dispensadoEm: null,
      criadoEm: new Date().toISOString(),
    };

    this.lembretes.unshift(novo);
    if (this.lembretes.length > MAX_LEMBRETES) {
      this.lembretes = this.lembretes.slice(0, MAX_LEMBRETES);
    }
    this.salvarLembretes();
    return novo;
  }

  atualizarLembrete(id, { titulo, dataHoraISO, recorrencia, observacao, concluido, adiarMinutos, dispensar } = {}) {
    const item = this.lembretes.find((l) => l.id === id);
    if (!item) return null;

    if (typeof titulo === 'string' && titulo.trim()) {
      item.titulo = titulo.trim().slice(0, 200);
    }
    if (dataHoraISO !== undefined) {
      if (!dataHoraISO) {
        item.dataHoraISO = null;
      } else {
        const dt = new Date(dataHoraISO);
        if (!Number.isNaN(dt.getTime())) {
          item.dataHoraISO = dt.toISOString();
          item.notificadoEm = null;
          item.dispensadoEm = null;
        }
      }
    }
    if (recorrencia && ['nenhuma', 'diario', 'semanal', 'mensal'].includes(recorrencia)) {
      item.recorrencia = recorrencia;
    }
    if (typeof observacao === 'string') {
      item.observacao = observacao.trim().slice(0, 300);
    }
    if (typeof adiarMinutos === 'number' && adiarMinutos > 0 && adiarMinutos <= 1440) {
      const novoAlvo = new Date(Date.now() + adiarMinutos * 60 * 1000);
      item.dataHoraISO = novoAlvo.toISOString();
      item.concluido = false;
      item.concluidoEm = null;
      item.notificadoEm = null;
      item.dispensadoEm = null;
    }
    if (dispensar === true) {
      item.dispensadoEm = new Date().toISOString();
    }
    if (typeof concluido === 'boolean') {
      item.concluido = concluido;
      item.concluidoEm = concluido ? new Date().toISOString() : null;
      if (concluido) {
        item.dispensadoEm = item.dispensadoEm || new Date().toISOString();
      }
    }

    this.salvarLembretes();
    return item;
  }

  listarLembretes({ incluirConcluidos = true } = {}) {
    const lista = incluirConcluidos ? [...this.lembretes] : this.lembretes.filter((l) => !l.concluido);
    return lista.sort((a, b) => {
      if (a.concluido !== b.concluido) return a.concluido ? 1 : -1;
      if (a.dataHoraISO && b.dataHoraISO) return new Date(a.dataHoraISO) - new Date(b.dataHoraISO);
      if (a.dataHoraISO) return -1;
      if (b.dataHoraISO) return 1;
      return new Date(b.criadoEm) - new Date(a.criadoEm);
    });
  }

  concluirLembrete(id, concluido = true) {
    return this.atualizarLembrete(id, { concluido: Boolean(concluido) });
  }

  removerLembrete(id) {
    const antes = this.lembretes.length;
    this.lembretes = this.lembretes.filter((l) => l.id !== id);
    if (this.lembretes.length !== antes) {
      this.salvarLembretes();
      return true;
    }
    return false;
  }

  coletarLembretesParaDisparar(agora = new Date()) {
    const agoraMs = agora.getTime();
    const disparar = [];
    let alterou = false;

    for (const item of this.lembretes) {
      if (item.concluido || !item.dataHoraISO || item.notificadoEm) continue;
      const alvoMs = new Date(item.dataHoraISO).getTime();
      if (Number.isNaN(alvoMs)) continue;

      if (alvoMs <= agoraMs) {
        item.notificadoEm = agora.toISOString();
        disparar.push({ ...item });
        alterou = true;

        if (item.recorrencia && item.recorrencia !== 'nenhuma') {
          const prox = new Date(alvoMs);
          if (item.recorrencia === 'diario') prox.setDate(prox.getDate() + 1);
          else if (item.recorrencia === 'semanal') prox.setDate(prox.getDate() + 7);
          else if (item.recorrencia === 'mensal') prox.setMonth(prox.getMonth() + 1);

          this.lembretes.unshift({
            id: gerarId('lem'),
            titulo: item.titulo,
            dataHoraISO: prox.toISOString(),
            recorrencia: item.recorrencia,
            observacao: item.observacao,
            origem: 'recorrencia',
            concluido: false,
            notificadoEm: null,
            dispensadoEm: null,
            criadoEm: agora.toISOString(),
          });
        }
      }
    }

    if (alterou) {
      if (this.lembretes.length > MAX_LEMBRETES) {
        this.lembretes = this.lembretes.slice(0, MAX_LEMBRETES);
      }
      this.salvarLembretes();
    }

    return disparar;
  }

  /**
   * Lembretes disparados recentemente que o celular ainda não dispensou (reconexão após tela apagada).
   */
  obterAlertasPendentes(agora = new Date()) {
    const limite = agora.getTime() - JANELA_ALERTA_PENDENTE_MS;
    return this.lembretes
      .filter((l) => {
        if (l.concluido || !l.notificadoEm || l.dispensadoEm) return false;
        const notifMs = new Date(l.notificadoEm).getTime();
        return !Number.isNaN(notifMs) && notifMs >= limite;
      })
      .map((l) => ({ ...l }));
  }

  // ==================== MEMÓRIAS PESSOAIS ====================

  adicionarMemoria({ fato, categoria = 'geral', origem = 'conversa' }) {
    const fatoLimpo = String(fato || '').trim().slice(0, 320);
    if (!fatoLimpo) return null;
    if (contemDadoSensivel(fatoLimpo)) {
      return { bloqueadoSensivel: true };
    }

    const categoriasValidas = ['rotina', 'lugar_objeto', 'pessoa', 'preferencia', 'trabalho', 'saude', 'financas', 'geral'];
    const cat = categoriasValidas.includes(categoria) ? categoria : 'geral';
    const normNovo = normalizarTextoComparacao(fatoLimpo);

    const existente = this.memorias.find((m) => normalizarTextoComparacao(m.fato) === normNovo);
    if (existente) {
      existente.atualizadoEm = new Date().toISOString();
      this.salvarMemorias();
      return existente;
    }

    const nova = {
      id: gerarId('mem'),
      categoria: cat,
      fato: fatoLimpo,
      origem,
      criadoEm: new Date().toISOString(),
      atualizadoEm: new Date().toISOString(),
    };

    this.memorias.unshift(nova);
    if (this.memorias.length > MAX_MEMORIAS) {
      this.memorias = this.memorias.slice(0, MAX_MEMORIAS);
    }
    this.salvarMemorias();
    return nova;
  }

  atualizarMemoria(id, { fato, categoria } = {}) {
    const item = this.memorias.find((m) => m.id === id);
    if (!item) return null;

    if (typeof fato === 'string' && fato.trim()) {
      const limpo = fato.trim().slice(0, 320);
      if (contemDadoSensivel(limpo)) {
        return { bloqueadoSensivel: true };
      }
      item.fato = limpo;
    }
    const categoriasValidas = ['rotina', 'lugar_objeto', 'pessoa', 'preferencia', 'trabalho', 'saude', 'financas', 'geral'];
    if (categoria && categoriasValidas.includes(categoria)) {
      item.categoria = categoria;
    }
    item.atualizadoEm = new Date().toISOString();
    this.salvarMemorias();
    return item;
  }

  listarMemorias() {
    return [...this.memorias];
  }

  removerMemoria(id) {
    const antes = this.memorias.length;
    this.memorias = this.memorias.filter((m) => m.id !== id);
    if (this.memorias.length !== antes) {
      this.salvarMemorias();
      return true;
    }
    return false;
  }

  // ==================== CONVERSA & DIÁRIO AMBIENTE ====================

  adicionarTurnoConversa({ papel, texto, expressao = 'neutro', temImagem = false, temAudio = false }) {
    const textoLimpo = String(texto || '').trim().slice(0, 2000);
    if (!textoLimpo) return null;

    const turno = {
      id: gerarId('msg'),
      papel: papel === 'assistente' ? 'assistente' : 'usuario',
      texto: textoLimpo,
      expressao,
      temImagem: Boolean(temImagem),
      temAudio: Boolean(temAudio),
      criadoEm: new Date().toISOString(),
    };

    this.conversas.push(turno);
    if (this.conversas.length > MAX_CONVERSA) {
      this.conversas = this.conversas.slice(-MAX_CONVERSA);
    }
    this.salvarConversas();
    return turno;
  }

  obterConversasRecentes(limite = 20) {
    return this.conversas.slice(-limite);
  }

  limparConversas() {
    this.conversas = [];
    this.salvarConversas();
  }

  registrarEventoAmbiente({ tipo = 'escuta', fonte = 'microfone', resumo = '', detalhes = '' }) {
    const resumoLimpo = String(resumo || '').trim().slice(0, 400);
    if (!resumoLimpo) return null;
    if (contemDadoSensivel(resumoLimpo)) return null;

    const registro = {
      id: gerarId('amb'),
      tipo,
      fonte: String(fonte || 'microfone').slice(0, 80),
      resumo: resumoLimpo,
      detalhes: String(detalhes || '').trim().slice(0, 500),
      criadoEm: new Date().toISOString(),
    };

    this.diario.unshift(registro);
    if (this.diario.length > MAX_DIARIO) {
      this.diario = this.diario.slice(0, MAX_DIARIO);
    }
    this.salvarDiario();
    return registro;
  }

  listarDiario(limite = 30) {
    return this.diario.slice(0, limite);
  }

  registrarSms({ remetente = 'SMS', texto = '', dataHoraISO = null }) {
    const textoLimpo = sanitizarTextoExterno(String(texto || '').trim()).slice(0, 600);
    if (!textoLimpo) return null;

    const item = {
      id: gerarId('sms'),
      remetente: String(remetente || 'SMS').trim().slice(0, 80),
      texto: textoLimpo,
      criadoEm: dataHoraISO && !Number.isNaN(new Date(dataHoraISO).getTime())
        ? new Date(dataHoraISO).toISOString()
        : new Date().toISOString(),
    };

    // Evita duplicata exata nos últimos 2 minutos
    const dup = this.sms.find(
      (s) =>
        s.remetente === item.remetente &&
        s.texto === item.texto &&
        Math.abs(new Date(s.criadoEm) - new Date(item.criadoEm)) < 120000
    );
    if (dup) return dup;

    this.sms.unshift(item);
    if (this.sms.length > MAX_SMS) {
      this.sms = this.sms.slice(0, MAX_SMS);
    }
    this.salvarSms();
    return item;
  }

  listarSms(limite = 25) {
    return this.sms.slice(0, limite);
  }

  registrarNotificacaoAndroid({ app = 'Android', titulo = '', texto = '' }) {
    const textoLimpo = sanitizarTextoExterno(String(texto || '').trim()).slice(0, 600);
    const tituloLimpo = sanitizarTextoExterno(String(titulo || '').trim()).slice(0, 140);
    if (!textoLimpo && !tituloLimpo) return null;

    const item = {
      id: gerarId('ntf'),
      app: String(app || 'Android').trim().slice(0, 60),
      titulo: tituloLimpo,
      texto: textoLimpo,
      criadoEm: new Date().toISOString(),
    };

    const dup = this.notificacoesAndroid.find(
      (n) =>
        n.app === item.app &&
        n.titulo === item.titulo &&
        n.texto === item.texto &&
        Date.now() - new Date(n.criadoEm).getTime() < 60000
    );
    if (dup) return dup;

    this.notificacoesAndroid.unshift(item);
    if (this.notificacoesAndroid.length > MAX_NOTIFICACOES_APP) {
      this.notificacoesAndroid = this.notificacoesAndroid.slice(0, MAX_NOTIFICACOES_APP);
    }
    this.salvarNotificacoesAndroid();
    return item;
  }

  listarNotificacoesAndroid(limite = 30) {
    return this.notificacoesAndroid.slice(0, limite);
  }

  obterAlarmesParaAgendar(agora = new Date()) {
    const agoraMs = agora.getTime();
    return this.lembretes
      .filter((l) => !l.concluido && l.dataHoraISO && !l.dispensadoEm)
      .map((l) => ({ ...l, alvoMs: new Date(l.dataHoraISO).getTime() }))
      .filter((l) => !Number.isNaN(l.alvoMs) && l.alvoMs >= agoraMs - 10 * 60 * 1000)
      .sort((a, b) => a.alvoMs - b.alvoMs);
  }

  carregarPerfilPessoal() {
    return carregarSobreMim(ARQUIVO_SOBRE_MIM) || '';
  }

  salvarPerfilAprendido() {
    escritaAtomicaArquivo(this.arquivoPerfilAprendido, JSON.stringify(this.perfilAprendido, null, 2));
  }

  aplicarAprendizadoPerfil(extracao = {}) {
    const { perfil, alterou } = mesclarAprendizadoNoPerfil(this.perfilAprendido, extracao);
    if (alterou) {
      this.perfilAprendido = perfil;
      this.salvarPerfilAprendido();
    }
    return { perfil: this.perfilAprendido, alterou };
  }

  removerFatoPerfil(categoria, indice) {
    if (!CATEGORIAS_PERFIL.includes(categoria)) return false;
    const lista = Array.isArray(this.perfilAprendido[categoria]) ? this.perfilAprendido[categoria] : [];
    if (indice < 0 || indice >= lista.length) return false;
    lista.splice(indice, 1);
    this.perfilAprendido[categoria] = lista;
    this.perfilAprendido.atualizadoEm = new Date().toISOString();
    this.salvarPerfilAprendido();
    return true;
  }

  exportarBackup() {
    return {
      versao: 1,
      exportadoEm: new Date().toISOString(),
      lembretes: this.lembretes,
      memorias: this.memorias,
      perfilAprendido: this.perfilAprendido,
      conversas: this.conversas,
      diario: this.diario,
      config: {
        nomeAssistente: this.config.nomeAssistente,
        personalidade: this.config.personalidade,
        corTema: this.config.corTema,
        modeloGemini: this.config.modeloGemini,
        vozNatural: this.config.vozNatural,
        velocidadeVoz: this.config.velocidadeVoz,
        whatsappNumeroDestino: this.config.whatsappNumeroDestino,
        notificarWhatsAppAutomatico: this.config.notificarWhatsAppAutomatico,
      },
    };
  }

  importarBackup(dados = {}) {
    if (!dados || typeof dados !== 'object') return false;
    if (Array.isArray(dados.lembretes)) {
      this.lembretes = dados.lembretes.slice(0, MAX_LEMBRETES);
      this.salvarLembretes();
    }
    if (Array.isArray(dados.memorias)) {
      this.memorias = dados.memorias.slice(0, MAX_MEMORIAS);
      this.salvarMemorias();
    }
    if (dados.perfilAprendido && typeof dados.perfilAprendido === 'object') {
      this.perfilAprendido = { ...criarPerfilVazio(), ...dados.perfilAprendido };
      this.salvarPerfilAprendido();
    }
    if (Array.isArray(dados.conversas)) {
      this.conversas = dados.conversas.slice(-MAX_CONVERSA);
      this.salvarConversas();
    }
    if (dados.config && typeof dados.config === 'object') {
      this.atualizarConfig(dados.config);
    }
    return true;
  }

  /**
   * Integração opcional somente-leitura com os arquivos do bot de WhatsApp (Meu agente).
   */
  carregarContextoWhatsAppSomenteLeitura() {
    if (!this.pastaWhatsApp) {
      return { conectado: false, contatos: [], pendencias: [], recentes: [] };
    }

    const contatosJson = lerJsonSeguro(path.join(this.pastaWhatsApp, 'contatos.json'), null);
    const memoriaLonga = lerJsonSeguro(path.join(this.pastaWhatsApp, 'memoria_contatos.json'), null);
    const historico = lerJsonSeguro(path.join(this.pastaWhatsApp, 'historico_conversas.json'), null);
    const aprendizado = lerJsonSeguro(path.join(this.pastaWhatsApp, 'aprendizado_estilo.json'), null);

    const contatos = [];
    const mapaNomesPorJid = new Map();

    if (aprendizado?.mapaJidNome && typeof aprendizado.mapaJidNome === 'object') {
      for (const [jid, nome] of Object.entries(aprendizado.mapaJidNome)) {
        if (nome) mapaNomesPorJid.set(jid, nome);
      }
    }

    if (contatosJson?.porNome && typeof contatosJson.porNome === 'object') {
      for (const [chave, p] of Object.entries(contatosJson.porNome)) {
        if (!p || typeof p !== 'object') continue;
        const nome = p.nome || chave;
        const rel = p.relacao ? ` (${p.relacao})` : '';
        contatos.push(`${nome}${rel}`);
      }
    }
    if (contatosJson?.porNumero && typeof contatosJson.porNumero === 'object') {
      for (const [num, p] of Object.entries(contatosJson.porNumero)) {
        if (!p || typeof p !== 'object') continue;
        const nome = p.nome || p.usarNome || num;
        const dig = num.replace(/\D/g, '');
        if (dig) mapaNomesPorJid.set(`${dig}@s.whatsapp.net`, nome);
        const rel = p.relacao ? ` (${p.relacao})` : '';
        if (!contatos.some((c) => c.startsWith(nome))) {
          contatos.push(`${nome}${rel}`);
        }
      }
    }

    const pendencias = [];
    const mapaAtualizacao = new Map();
    if (memoriaLonga?.contatos && typeof memoriaLonga.contatos === 'object') {
      for (const [jid, c] of Object.entries(memoriaLonga.contatos)) {
        const nome = c?.nome || mapaNomesPorJid.get(jid) || jid.split('@')[0];
        if (c?.nome) mapaNomesPorJid.set(jid, c.nome);
        if (c?.atualizadoEm) {
          const ms = new Date(c.atualizadoEm).getTime();
          if (!Number.isNaN(ms)) mapaAtualizacao.set(jid, ms);
        }
        const comps = Array.isArray(c?.compromissosAbertos)
          ? c.compromissosAbertos.filter(Boolean).slice(0, 3)
          : Array.isArray(c?.pendencias)
          ? c.pendencias.filter(Boolean).slice(0, 3)
          : [];
        const fatos = Array.isArray(c?.fatos) ? c.fatos.filter(Boolean).slice(0, 3) : [];
        const prefs = Array.isArray(c?.preferencias) ? c.preferencias.filter(Boolean).slice(0, 2) : [];
        const pessoas = Array.isArray(c?.pessoasMencionadas) ? c.pessoasMencionadas.filter(Boolean).slice(0, 3) : [];
        const partes = [];
        if (c?.relacao) partes.push(`relação: ${c.relacao}`);
        if (comps.length) partes.push(`compromissos: ${comps.join('; ')}`);
        if (fatos.length) partes.push(`fatos: ${fatos.join('; ')}`);
        if (prefs.length) partes.push(`preferências: ${prefs.join('; ')}`);
        if (pessoas.length) partes.push(`pessoas: ${pessoas.join(', ')}`);
        if (partes.length) pendencias.push(`- ${nome}: ${partes.join(' | ')}`);
      }
    }

    const recentes = [];
    if (historico && typeof historico === 'object') {
      const entradas = Object.entries(historico)
        .filter(([, msgs]) => Array.isArray(msgs) && msgs.length > 0)
        .map(([jid, msgs]) => {
          const ult = msgs[msgs.length - 1];
          const textoBruto =
            ult?.texto ||
            (Array.isArray(ult?.parts) ? ult.parts.map((p) => p?.text || '').join(' ') : '');
          const nome = mapaNomesPorJid.get(jid) || jid.split('@')[0];
          const ts = ult?.timestamp || mapaAtualizacao.get(jid) || 0;
          const quem = ult?.de === 'eu' || ult?.role === 'model' ? 'você' : nome;
          return {
            nome,
            ts,
            texto: String(textoBruto || '').replace(/\s+/g, ' ').trim().slice(0, 140),
            quem,
          };
        })
        .filter((e) => e.texto && !contemDadoSensivel(e.texto))
        .sort((a, b) => b.ts - a.ts)
        .slice(0, 10);

      for (const e of entradas) {
        const hora = e.ts ? new Date(e.ts).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) : '';
        recentes.push(`- ${e.nome}${hora ? ` (${hora})` : ''}: [${e.quem}] "${e.texto}"`);
      }
    }

    return {
      conectado: true,
      contatos: contatos.slice(0, 45),
      pendencias: pendencias.slice(0, 20),
      recentes,
    };
  }

  obterSnapshotEstado() {
    const wa = this.carregarContextoWhatsAppSomenteLeitura();
    return {
      config: {
        nomeAssistente: this.config.nomeAssistente,
        personalidade: this.config.personalidade,
        corTema: this.config.corTema,
        modeloGemini: this.config.modeloGemini,
        vozNatural: this.config.vozNatural,
        vozPreferida: this.config.vozPreferida,
        velocidadeVoz: this.config.velocidadeVoz,
        tomVoz: this.config.tomVoz,
        falarLembretesAutomatico: this.config.falarLembretesAutomatico,
        whatsappNumeroDestino: this.config.whatsappNumeroDestino || '',
        callmebotApiKeyConfigurada: Boolean(this.config.callmebotApiKey),
        notificarWhatsAppAutomatico: this.config.notificarWhatsAppAutomatico !== false,
      },
      lembretes: this.listarLembretes({ incluirConcluidos: true }),
      alertasPendentes: this.obterAlertasPendentes(new Date()),
      memorias: this.listarMemorias(),
      perfilAprendido: this.perfilAprendido,
      conversas: this.obterConversasRecentes(30),
      diario: this.listarDiario(25),
      sms: this.listarSms(20),
      notificacoesAndroid: this.listarNotificacoesAndroid(25),
      whatsappLeituraConectado: wa.conectado,
      whatsappBotRecentes: wa.recentes || [],
      whatsappBotPendencias: wa.pendencias || [],
      agoraISO: new Date().toISOString(),
    };
  }
}
