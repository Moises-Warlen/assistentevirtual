import { MsEdgeTTS, OUTPUT_FORMAT } from 'msedge-tts';

export const VOZES_NEURAIS_PTBR = [
  { id: 'pt-BR-FranciscaNeural', nome: 'Francisca (Feminina Natural — HD)', genero: 'Female' },
  { id: 'pt-BR-ThalitaMultilingualNeural', nome: 'Thalita (Feminina Suave — HD)', genero: 'Female' },
  { id: 'pt-BR-AntonioNeural', nome: 'Antonio (Masculina Natural — HD)', genero: 'Male' },
];

const CACHE_AUDIO_MAX = 32;
const cacheAudio = new Map();

function converterVelocidadeParaProsody(velocidade = 1.0) {
  const v = Math.min(1.6, Math.max(0.6, Number(velocidade) || 1.0));
  const pct = Math.round((v - 1.0) * 100);
  return pct >= 0 ? `+${pct}%` : `${pct}%`;
}

function limparTextoParaVoz(texto = '') {
  return String(texto || '')
    .replace(/[*_`#]+/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 1000);
}

async function sintetizarComVoz(texto, vozId, velocidade) {
  const tts = new MsEdgeTTS({ connectionTimeoutMs: 7000, synthesisTimeoutMs: 12000 });
  try {
    await tts.setMetadata(vozId, OUTPUT_FORMAT.AUDIO_24KHZ_96KBITRATE_MONO_MP3);
    const rate = converterVelocidadeParaProsody(velocidade);
    const { audioStream } = tts.toStream(texto, { rate });
    const chunks = [];
    for await (const chunk of audioStream) {
      chunks.push(chunk);
    }
    const buffer = Buffer.concat(chunks);
    if (!buffer.length) {
      throw new Error('Áudio neural vazio.');
    }
    return buffer;
  } finally {
    try {
      tts.close();
    } catch {
      // ignora
    }
  }
}

export async function sintetizarVozNatural({
  texto,
  voz = 'pt-BR-FranciscaNeural',
  velocidade = 1.03,
} = {}) {
  const limpo = limparTextoParaVoz(texto);
  if (!limpo) {
    throw new Error('Texto vazio para síntese de voz.');
  }

  const vozPreferida = VOZES_NEURAIS_PTBR.some((v) => v.id === voz)
    ? voz
    : 'pt-BR-FranciscaNeural';

  const chaveCache = `${vozPreferida}|${Number(velocidade).toFixed(2)}|${limpo}`;
  if (cacheAudio.has(chaveCache)) {
    return { buffer: cacheAudio.get(chaveCache), vozUsada: vozPreferida, cache: true };
  }

  const ordemVozes = [
    vozPreferida,
    ...VOZES_NEURAIS_PTBR.map((v) => v.id).filter((id) => id !== vozPreferida),
  ];

  let ultimoErro = null;
  for (const candidata of ordemVozes) {
    try {
      const buffer = await sintetizarComVoz(limpo, candidata, velocidade);
      if (cacheAudio.size >= CACHE_AUDIO_MAX) {
        const primeiraChave = cacheAudio.keys().next().value;
        cacheAudio.delete(primeiraChave);
      }
      cacheAudio.set(chaveCache, buffer);
      return { buffer, vozUsada: candidata, cache: false };
    } catch (erro) {
      ultimoErro = erro;
    }
  }

  throw ultimoErro || new Error('Falha ao sintetizar voz natural.');
}
