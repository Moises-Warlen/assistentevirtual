import fs from 'node:fs';
import path from 'node:path';
import * as webpush from 'web-push';
import { escritaAtomicaArquivo } from './config.js';

function lerJsonSeguro(caminho, fallback) {
  try {
    if (!fs.existsSync(caminho)) return fallback;
    const raw = fs.readFileSync(caminho, 'utf8');
    return raw.trim() ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

export class GerenciadorPush {
  constructor(pastaDados, { clientePush = webpush } = {}) {
    this.pastaDados = path.resolve(pastaDados);
    this.clientePush = clientePush;
    this.arquivoVapid = path.join(this.pastaDados, 'vapid.json');
    this.arquivoInscricoes = path.join(this.pastaDados, 'push_subscriptions.json');
    this.vapid = null;
    this.inscricoes = [];
    this.carregar();
  }

  carregar() {
    if (!fs.existsSync(this.pastaDados)) {
      fs.mkdirSync(this.pastaDados, { recursive: true });
    }

    let vapid = lerJsonSeguro(this.arquivoVapid, null);
    if (!vapid?.publicKey || !vapid?.privateKey) {
      vapid = this.clientePush.generateVAPIDKeys();
      escritaAtomicaArquivo(this.arquivoVapid, JSON.stringify(vapid, null, 2));
    }
    this.vapid = vapid;

    try {
      // FCM exige subject válido (mailto com domínio real ou https://), rejeita .local
      this.clientePush.setVapidDetails(
        'mailto:aura@myasistente.app',
        this.vapid.publicKey,
        this.vapid.privateKey
      );
    } catch {
      // Ignora se cliente mockado não implementar setVapidDetails
    }

    const dados = lerJsonSeguro(this.arquivoInscricoes, { itens: [] });
    this.inscricoes = Array.isArray(dados?.itens) ? dados.itens : [];
  }

  salvarInscricoes() {
    escritaAtomicaArquivo(
      this.arquivoInscricoes,
      JSON.stringify({ versao: 1, atualizadoEm: new Date().toISOString(), itens: this.inscricoes }, null, 2)
    );
  }

  obterChavePublica() {
    return this.vapid?.publicKey || '';
  }

  inscrever(subscription) {
    if (!subscription?.endpoint || !subscription?.keys?.p256dh || !subscription?.keys?.auth) {
      return null;
    }
    const existente = this.inscricoes.find((s) => s.endpoint === subscription.endpoint);
    if (existente) {
      existente.keys = subscription.keys;
      existente.atualizadoEm = new Date().toISOString();
    } else {
      this.inscricoes.push({
        endpoint: subscription.endpoint,
        keys: subscription.keys,
        criadoEm: new Date().toISOString(),
        atualizadoEm: new Date().toISOString(),
      });
    }
    if (this.inscricoes.length > 20) {
      this.inscricoes = this.inscricoes.slice(-20);
    }
    this.salvarInscricoes();
    return { total: this.inscricoes.length };
  }

  remover(endpoint) {
    const antes = this.inscricoes.length;
    this.inscricoes = this.inscricoes.filter((s) => s.endpoint !== endpoint);
    if (this.inscricoes.length !== antes) {
      this.salvarInscricoes();
      return true;
    }
    return false;
  }

  async enviarParaTodos({ titulo, corpo, tag = 'aura-lembrete', lembreteId = '', url = '/' }) {
    if (!this.inscricoes.length) {
      return { enviados: 0, removidos: 0, erros: [] };
    }

    const payload = JSON.stringify({
      titulo,
      corpo,
      tag,
      lembreteId,
      url,
      ts: Date.now(),
    });

    let enviados = 0;
    let removidos = 0;
    const erros = [];
    const manter = [];

    for (const sub of this.inscricoes) {
      try {
        await this.clientePush.sendNotification(sub, payload, { TTL: 3600, urgency: 'high' });
        enviados++;
        manter.push(sub);
      } catch (erro) {
        const status = erro?.statusCode || erro?.status || 0;
        const detalhe = String(erro?.body || erro?.message || 'Erro desconhecido').slice(0, 180);
        if (status === 404 || status === 410 || status === 400 || status === 401 || status === 403) {
          // Remove assinatura expirada ou incompatível com a chave VAPID atual
          removidos++;
        } else {
          manter.push(sub);
        }
        erros.push({ status, detalhe });
      }
    }

    if (removidos > 0) {
      this.inscricoes = manter;
      this.salvarInscricoes();
    }

    return { enviados, removidos, erros };
  }

  async enviarAlertaLembrete(lembrete) {
    return this.enviarParaTodos({
      titulo: `⏰ Lembrete: ${lembrete.titulo}`,
      corpo: lembrete.observacao || 'Toque para abrir, concluir ou adiar.',
      tag: `lembrete-${lembrete.id}`,
      lembreteId: lembrete.id,
      url: '/',
    });
  }
}
