import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';

export const MODELO_GEMINI = process.env.GEMINI_MODEL?.trim() || 'gemini-3.5-flash-lite';
export const MODELOS_RESERVA_GEMINI = ['gemini-3.5-flash', 'gemini-3.1-flash-lite', 'gemini-3.6-flash'];
export const ARQUIVO_SOBRE_MIM = path.resolve('sobre_mim.txt');
export const PASTA_DADOS_PADRAO = path.resolve('dados_assistente');

export function resolverPastaWhatsAppProjeto() {
  const configurado = process.env.WHATSAPP_PROJETO_DIR?.trim();
  if (configurado) {
    const abs = path.resolve(configurado);
    return fs.existsSync(abs) ? abs : '';
  }
  // Auto-detecta pasta irmã "Meu agente" somente leitura, se existir
  const irma = path.resolve('..', 'Meu agente');
  if (fs.existsSync(path.join(irma, 'contatos.json'))) {
    return irma;
  }
  return '';
}

export function obterGeminiApiKey() {
  const chave = process.env.GEMINI_API_KEY?.trim() || '';
  if (!chave) {
    console.error('❌ Erro: defina GEMINI_API_KEY no arquivo .env antes de iniciar.');
    process.exit(1);
  }
  return chave;
}

export function escritaAtomicaArquivo(caminhoArquivo, conteudo) {
  const dir = path.dirname(caminhoArquivo);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  const tmpPath = `${caminhoArquivo}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, conteudo, 'utf8');
  if (fs.existsSync(caminhoArquivo)) {
    try {
      fs.copyFileSync(caminhoArquivo, `${caminhoArquivo}.bak`);
    } catch {
      // Melhor esforço
    }
  }
  fs.renameSync(tmpPath, caminhoArquivo);
}

export function obterPeriodoDoDia(data = new Date()) {
  const hora = data.getHours();
  if (hora >= 5 && hora < 12) return `manhã (${hora}h)`;
  if (hora >= 12 && hora < 18) return `tarde (${hora}h)`;
  return `noite (${hora}h)`;
}

let cacheSobreMimMtime = 0;
let cacheSobreMimTexto = '';

export function carregarSobreMim(caminhoSobreMim = ARQUIVO_SOBRE_MIM) {
  try {
    if (!fs.existsSync(caminhoSobreMim)) {
      cacheSobreMimTexto = '';
      cacheSobreMimMtime = 0;
      return '';
    }
    const stats = fs.statSync(caminhoSobreMim);
    if (stats.mtimeMs === cacheSobreMimMtime) {
      return cacheSobreMimTexto;
    }
    const linhas = fs
      .readFileSync(caminhoSobreMim, 'utf8')
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l && !l.startsWith('#'));

    cacheSobreMimTexto = linhas.join('\n');
    cacheSobreMimMtime = stats.mtimeMs;
  } catch {
    // Ignora erro de leitura
  }
  return cacheSobreMimTexto;
}
