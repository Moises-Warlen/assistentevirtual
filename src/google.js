import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { escritaAtomicaArquivo } from './config.js';

const GOOGLE_SCOPES = [
  'https://www.googleapis.com/auth/calendar',
  'https://www.googleapis.com/auth/gmail.modify',
  'https://www.googleapis.com/auth/drive.readonly',
  'https://www.googleapis.com/auth/userinfo.email',
].join(' ');

function lerJsonSeguro(caminho, fallback) {
  try {
    if (!fs.existsSync(caminho)) return fallback;
    const raw = fs.readFileSync(caminho, 'utf8');
    return raw.trim() ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function extrairHeader(headers = [], nome = '') {
  const alvo = nome.toLowerCase();
  const item = headers.find((h) => String(h?.name || '').toLowerCase() === alvo);
  return item?.value || '';
}

function codificarBase64Url(texto = '') {
  return Buffer.from(texto, 'utf8')
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

export class ClienteGoogleWorkspace {
  constructor(pastaDados, { fetchImpl = globalThis.fetch } = {}) {
    this.pastaDados = path.resolve(pastaDados);
    this.fetch = fetchImpl;
    this.arquivoTokens = path.join(this.pastaDados, 'google_tokens.json');
    this.statesPendentes = new Map();
    this.cacheResumo = { ts: 0, dados: null };
    this.tokens = lerJsonSeguro(this.arquivoTokens, null);
  }

  obterCredenciais() {
    const clientId = (process.env.GOOGLE_CLIENT_ID || '').trim();
    const clientSecret = (process.env.GOOGLE_CLIENT_SECRET || '').trim();
    const redirectUriEnv = (process.env.GOOGLE_REDIRECT_URI || '').trim();
    return {
      configurado: Boolean(clientId && clientSecret),
      clientId,
      clientSecret,
      redirectUriEnv,
    };
  }

  estaConectado() {
    return Boolean(this.tokens?.access_token || this.tokens?.refresh_token);
  }

  obterStatus() {
    const cred = this.obterCredenciais();
    return {
      credenciaisConfiguradas: cred.configurado,
      conectado: this.estaConectado(),
      email: this.tokens?.email || '',
      escopos: ['Agenda', 'Gmail', 'Drive'],
    };
  }

  salvarTokens(novosTokens) {
    this.tokens = { ...(this.tokens || {}), ...novosTokens, atualizadoEm: new Date().toISOString() };
    escritaAtomicaArquivo(this.arquivoTokens, JSON.stringify(this.tokens, null, 2));
    this.cacheResumo = { ts: 0, dados: null };
  }

  desconectar() {
    this.tokens = null;
    this.cacheResumo = { ts: 0, dados: null };
    if (fs.existsSync(this.arquivoTokens)) {
      try {
        fs.unlinkSync(this.arquivoTokens);
      } catch {
        // ignora
      }
    }
  }

  gerarUrlAutorizacao(redirectUriFallback) {
    const cred = this.obterCredenciais();
    if (!cred.configurado) {
      throw new Error('Defina GOOGLE_CLIENT_ID e GOOGLE_CLIENT_SECRET no .env.');
    }
    const redirectUri = cred.redirectUriEnv || redirectUriFallback;
    const state = crypto.randomBytes(16).toString('hex');
    this.statesPendentes.set(state, { redirectUri, criadoEm: Date.now() });

    const params = new URLSearchParams({
      client_id: cred.clientId,
      redirect_uri: redirectUri,
      response_type: 'code',
      scope: GOOGLE_SCOPES,
      access_type: 'offline',
      prompt: 'consent',
      state,
    });

    return `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`;
  }

  async concluirCallback({ code, state, redirectUriFallback }) {
    const cred = this.obterCredenciais();
    if (!cred.configurado) throw new Error('Credenciais Google não configuradas.');

    const salvo = this.statesPendentes.get(state);
    this.statesPendentes.delete(state);
    const redirectUri = salvo?.redirectUri || cred.redirectUriEnv || redirectUriFallback;

    const resp = await this.fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code,
        client_id: cred.clientId,
        client_secret: cred.clientSecret,
        redirect_uri: redirectUri,
        grant_type: 'authorization_code',
      }),
    });

    const data = await resp.json();
    if (!resp.ok || !data.access_token) {
      throw new Error(data?.error_description || data?.error || 'Falha ao trocar código Google.');
    }

    let email = '';
    try {
      const infoResp = await this.fetch('https://www.googleapis.com/oauth2/v2/userinfo', {
        headers: { Authorization: `Bearer ${data.access_token}` },
      });
      const info = await infoResp.json();
      email = info?.email || '';
    } catch {
      // opcional
    }

    this.salvarTokens({
      access_token: data.access_token,
      refresh_token: data.refresh_token || this.tokens?.refresh_token || '',
      expires_at: Date.now() + (Number(data.expires_in) || 3600) * 1000,
      email,
    });

    return this.obterStatus();
  }

  async obterAccessTokenValido() {
    if (!this.estaConectado()) {
      throw new Error('Conta Google não conectada.');
    }

    const expiraEm = Number(this.tokens?.expires_at || 0);
    if (this.tokens?.access_token && expiraEm > Date.now() + 60000) {
      return this.tokens.access_token;
    }

    const cred = this.obterCredenciais();
    if (!this.tokens?.refresh_token || !cred.configurado) {
      if (this.tokens?.access_token) return this.tokens.access_token;
      throw new Error('Token Google expirado. Reconecte sua conta em Ajustes.');
    }

    const resp = await this.fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: cred.clientId,
        client_secret: cred.clientSecret,
        refresh_token: this.tokens.refresh_token,
        grant_type: 'refresh_token',
      }),
    });
    const data = await resp.json();
    if (!resp.ok || !data.access_token) {
      throw new Error('Falha ao renovar acesso Google. Reconecte em Ajustes.');
    }

    this.salvarTokens({
      access_token: data.access_token,
      expires_at: Date.now() + (Number(data.expires_in) || 3600) * 1000,
    });
    return data.access_token;
  }

  async googleFetch(url, options = {}) {
    const token = await this.obterAccessTokenValido();
    const headers = {
      Authorization: `Bearer ${token}`,
      ...(options.headers || {}),
    };
    const resp = await this.fetch(url, { ...options, headers });
    const texto = await resp.text();
    let json = null;
    try {
      json = texto ? JSON.parse(texto) : {};
    } catch {
      json = { textoBruto: texto };
    }
    if (!resp.ok) {
      const msg = json?.error?.message || json?.error_description || `Google API ${resp.status}`;
      throw new Error(msg);
    }
    return json;
  }

  // ==================== AGENDA (GOOGLE CALENDAR) ====================

  async listarProximosEventosAgenda({ maxResults = 8, dias = 7 } = {}) {
    const agora = new Date();
    const ate = new Date(agora.getTime() + dias * 24 * 60 * 60 * 1000);
    const params = new URLSearchParams({
      timeMin: agora.toISOString(),
      timeMax: ate.toISOString(),
      singleEvents: 'true',
      orderBy: 'startTime',
      maxResults: String(maxResults),
    });
    const data = await this.googleFetch(`https://www.googleapis.com/calendar/v3/calendars/primary/events?${params}`);
    return (data.items || []).map((ev) => ({
      id: ev.id,
      titulo: ev.summary || '(Sem título)',
      inicio: ev.start?.dateTime || ev.start?.date || '',
      fim: ev.end?.dateTime || ev.end?.date || '',
      local: ev.location || '',
    }));
  }

  async criarEventoAgenda({ titulo, inicioISO, fimISO = '', descricao = '' }) {
    const inicioDt = new Date(inicioISO);
    if (Number.isNaN(inicioDt.getTime())) {
      throw new Error('Data/hora inválida para o evento da Agenda.');
    }
    const fimDt = fimISO && !Number.isNaN(new Date(fimISO).getTime())
      ? new Date(fimISO)
      : new Date(inicioDt.getTime() + 60 * 60 * 1000);

    const payload = {
      summary: String(titulo || 'Compromisso').slice(0, 200),
      description: String(descricao || '').slice(0, 500),
      start: { dateTime: inicioDt.toISOString() },
      end: { dateTime: fimDt.toISOString() },
    };

    const criado = await this.googleFetch('https://www.googleapis.com/calendar/v3/calendars/primary/events', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    this.cacheResumo = { ts: 0, dados: null };
    return {
      id: criado.id,
      titulo: criado.summary,
      inicio: criado.start?.dateTime || '',
      link: criado.htmlLink || '',
    };
  }

  // ==================== GMAIL ====================

  async listarEmails({ query = '', maxResults = 6 } = {}) {
    const params = new URLSearchParams({ maxResults: String(maxResults) });
    if (query) params.set('q', query);
    const list = await this.googleFetch(`https://gmail.googleapis.com/gmail/v1/users/me/messages?${params}`);
    const msgs = Array.isArray(list.messages) ? list.messages.slice(0, maxResults) : [];

    const detalhes = [];
    for (const m of msgs) {
      try {
        const d = await this.googleFetch(
          `https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(m.id)}?format=metadata&metadataHeaders=From&metadataHeaders=Subject&metadataHeaders=Date`
        );
        const headers = d?.payload?.headers || [];
        detalhes.push({
          id: d.id,
          de: extrairHeader(headers, 'From').slice(0, 80),
          assunto: extrairHeader(headers, 'Subject').slice(0, 120) || '(sem assunto)',
          data: extrairHeader(headers, 'Date').slice(0, 40),
          trecho: String(d.snippet || '').slice(0, 180),
        });
      } catch {
        // ignora falha pontual
      }
    }
    return detalhes;
  }

  async enviarEmail({ para, assunto, corpo }) {
    if (!para || !para.includes('@')) {
      throw new Error('Informe um e-mail destinatário válido.');
    }
    const assuntoLimpo = String(assunto || 'Mensagem da Aura').replace(/[\r\n]+/g, ' ').trim();
    const mime = [
      `To: ${para.trim()}`,
      `Subject: =?UTF-8?B?${Buffer.from(assuntoLimpo, 'utf8').toString('base64')}?=`,
      'Content-Type: text/plain; charset="UTF-8"',
      'MIME-Version: 1.0',
      '',
      String(corpo || '').trim(),
    ].join('\r\n');

    const res = await this.googleFetch('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ raw: codificarBase64Url(mime) }),
    });
    return { id: res.id, enviadoPara: para };
  }

  // ==================== GOOGLE DRIVE ====================

  async buscarArquivosDrive({ query = '', maxResults = 8 } = {}) {
    const qPartes = ['trashed = false'];
    if (query) {
      const seguro = String(query).replace(/['\\]/g, '').trim();
      if (seguro) qPartes.push(`name contains '${seguro}'`);
    }
    const params = new URLSearchParams({
      q: qPartes.join(' and '),
      pageSize: String(maxResults),
      orderBy: 'modifiedTime desc',
      fields: 'files(id,name,mimeType,modifiedTime,webViewLink)',
    });
    const data = await this.googleFetch(`https://www.googleapis.com/drive/v3/files?${params}`);
    return (data.files || []).map((f) => ({
      id: f.id,
      nome: f.name,
      tipo: f.mimeType,
      modificadoEm: f.modifiedTime,
      link: f.webViewLink || '',
    }));
  }

  async obterContextoRapido() {
    if (!this.estaConectado()) return null;
    if (this.cacheResumo.dados && Date.now() - this.cacheResumo.ts < 60000) {
      return this.cacheResumo.dados;
    }

    const [eventos, emails, arquivos] = await Promise.all([
      this.listarProximosEventosAgenda({ maxResults: 6, dias: 5 }).catch(() => []),
      this.listarEmails({ maxResults: 5 }).catch(() => []),
      this.buscarArquivosDrive({ maxResults: 5 }).catch(() => []),
    ]);

    const dados = { eventos, emails, arquivos };
    this.cacheResumo = { ts: Date.now(), dados };
    return dados;
  }
}
