import { Type } from '@google/genai';
import { MODELO_GEMINI, MODELOS_RESERVA_GEMINI } from './config.js';
import { contemDadoSensivel } from './security.js';

export const CATEGORIAS_PERFIL = [
  'identidade',
  'familiaEPessoas',
  'rotinaEHorarios',
  'gostosEPreferencias',
  'objetivosEProjetos',
];

export const SCHEMA_APRENDIZADO = {
  type: Type.OBJECT,
  properties: {
    teveFatoNovo: {
      type: Type.BOOLEAN,
      description: 'true se a fala trouxe algum fato pessoal, preferência, hábito, pessoa, rotina ou correção útil sobre o usuário.',
    },
    identidade: {
      type: Type.ARRAY,
      description: 'Fatos sobre trabalho, profissão, cidade, bens, pets, saúde geral.',
      items: { type: Type.STRING },
    },
    familiaEPessoas: {
      type: Type.ARRAY,
      description: 'Cônjuge, filhos, parentes, amigos, colegas e relações com o usuário.',
      items: { type: Type.STRING },
    },
    rotinaEHorarios: {
      type: Type.ARRAY,
      description: 'Horários habituais, rotina diária, trabalho, sono, hábitos recorrentes.',
      items: { type: Type.STRING },
    },
    gostosEPreferencias: {
      type: Type.ARRAY,
      description: 'Gostos, hobbies, comidas, estilo de conversa preferido, o que gosta ou não gosta.',
      items: { type: Type.STRING },
    },
    objetivosEProjetos: {
      type: Type.ARRAY,
      description: 'Planos, metas, projetos em andamento, compras planejadas.',
      items: { type: Type.STRING },
    },
    removerFatosAntigos: {
      type: Type.ARRAY,
      description: 'Trechos exatos ou palavras-chave de fatos antigos do perfil que ficaram errados ou desatualizados após esta fala.',
      items: { type: Type.STRING },
    },
  },
  required: ['teveFatoNovo'],
};

function normalizar(texto = '') {
  return String(texto || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

export function criarPerfilVazio() {
  return {
    versao: 1,
    atualizadoEm: new Date().toISOString(),
    identidade: [],
    familiaEPessoas: [],
    rotinaEHorarios: [],
    gostosEPreferencias: [],
    objetivosEProjetos: [],
  };
}

export function mesclarAprendizadoNoPerfil(perfilAtual, extracao = {}) {
  const base = { ...criarPerfilVazio(), ...(perfilAtual || {}) };
  let alterou = false;

  const removerLista = Array.isArray(extracao.removerFatosAntigos)
    ? extracao.removerFatosAntigos.map(normalizar).filter((x) => x.length >= 3)
    : [];

  if (removerLista.length > 0) {
    for (const cat of CATEGORIAS_PERFIL) {
      const lista = Array.isArray(base[cat]) ? base[cat] : [];
      const filtrada = lista.filter((item) => {
        const normItem = normalizar(item);
        return !removerLista.some((rem) => normItem.includes(rem) || rem.includes(normItem));
      });
      if (filtrada.length !== lista.length) {
        base[cat] = filtrada;
        alterou = true;
      }
    }
  }

  for (const cat of CATEGORIAS_PERFIL) {
    const listaAtual = Array.isArray(base[cat]) ? [...base[cat]] : [];
    const novos = Array.isArray(extracao[cat]) ? extracao[cat] : [];

    for (const bruto of novos) {
      const limpo = String(bruto || '').trim().slice(0, 220);
      if (!limpo || limpo.length < 4) continue;
      if (contemDadoSensivel(limpo)) continue;

      const normNovo = normalizar(limpo);
      const jaExiste = listaAtual.some((item) => normalizar(item) === normNovo);
      if (!jaExiste) {
        listaAtual.unshift(limpo);
        alterou = true;
      }
    }

    base[cat] = listaAtual.slice(0, 40);
  }

  if (alterou) {
    base.atualizadoEm = new Date().toISOString();
  }
  return { perfil: base, alterou };
}

export function formatarPerfilAprendidoParaPrompt(perfil = {}) {
  const labels = {
    identidade: 'Identidade e dia a dia',
    familiaEPessoas: 'Família e pessoas',
    rotinaEHorarios: 'Rotina e horários',
    gostosEPreferencias: 'Gostos e preferências',
    objetivosEProjetos: 'Projetos e objetivos',
  };

  const blocos = [];
  for (const cat of CATEGORIAS_PERFIL) {
    const itens = Array.isArray(perfil[cat]) ? perfil[cat] : [];
    if (itens.length > 0) {
      blocos.push(`${labels[cat]}:\n${itens.map((x) => `- ${x}`).join('\n')}`);
    }
  }
  return blocos.join('\n\n');
}

export async function extrairAprendizadoSobreUsuario({
  textoUsuario = '',
  falaAssistente = '',
  repo,
  clienteGemini = null,
}) {
  const limpo = String(textoUsuario || '').trim();
  if (!limpo || limpo.length < 8) return { alterou: false };
  // Ignora comandos puramente operacionais sem informação pessoal
  if (/^(oi|olá|ola|tudo bem|bom dia|boa tarde|boa noite|que horas|obrigado|valeu|sim|não|nao|ok)\b[.!?]*$/i.test(limpo)) {
    return { alterou: false };
  }
  if (!clienteGemini) return { alterou: false };

  const perfilTexto = formatarPerfilAprendidoParaPrompt(repo.perfilAprendido) || '(vazio ainda)';
  const systemInstruction = [
    'Você é o módulo de memória de longo prazo da Aura. Extraia APENAS fatos reais, preferências, hábitos, pessoas, rotinas ou objetivos ditos pelo Moisés sobre ele mesmo.',
    'REGRAS:',
    '1. Se a frase for apenas uma pergunta comum sem revelar nada sobre ele (ex: "que horas são?", "abre o youtube"), retorne teveFatoNovo=false.',
    '2. Nunca salve senhas, CPF, números de cartão, códigos bancários nem suposições inventadas.',
    '3. Se o usuário corrigir uma informação que já está no perfil atual, coloque o trecho antigo em "removerFatosAntigos" e a versão certa na categoria correta.',
    '4. Escreva frases curtas e diretas em 3ª pessoa (ex: "Gosta de café sem açúcar", "Trabalha com suporte de TI").',
    '',
    `PERFIL ATUAL JÁ APRENDIDO:\n${perfilTexto}`,
  ].join('\n');

  const modelos = [MODELO_GEMINI, ...MODELOS_RESERVA_GEMINI].filter(
    (m, i, arr) => m && arr.indexOf(m) === i
  );

  for (const modelo of modelos) {
    try {
      const resp = await clienteGemini.models.generateContent({
        model: modelo,
        contents: [
          {
            role: 'user',
            parts: [{ text: `Moisés disse: "${limpo}"\nAssistente respondeu: "${String(falaAssistente || '').slice(0, 200)}"` }],
          },
        ],
        config: {
          systemInstruction,
          responseMimeType: 'application/json',
          responseSchema: SCHEMA_APRENDIZADO,
          temperature: 0.2,
        },
      });
      const txt = typeof resp?.text === 'string' ? resp.text : resp?.candidates?.[0]?.content?.parts?.[0]?.text || '';
      const dados = JSON.parse(txt);
      if (!dados?.teveFatoNovo) return { alterou: false };
      return repo.aplicarAprendizadoPerfil(dados);
    } catch (erro) {
      const msg = String(erro?.message || erro || '');
      if (!/503|429|404|overloaded|unavailable|quota|RESOURCE_EXHAUSTED/i.test(msg)) {
        break;
      }
    }
  }
  return { alterou: false };
}
