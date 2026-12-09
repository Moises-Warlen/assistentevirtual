/**
 * Proteção de dados sensíveis:
 * - contemDadoSensivel: usado na memória pessoal (impede salvar senhas/CPF/cartão explícitos)
 * - sanitizarTextoExterno: mascara credenciais/códigos OTP em SMS/notificações sem descartar mensagens úteis
 */
const PADROES_DADO_SENSIVEL = [
  /\b\d{3}\.?\d{3}\.?\d{3}-?\d{2}\b/, // CPF
  /\b(?:\d[ -]*?){13,16}\b/, // Número de cartão
  /\b(?:senha|password)\b[^.?!]{0,30}(?:\s+(?:e|é)\s+|[=:]\s*)\S+/i,
  /\b(?:pin|cvv|cvc)\b(?:\s+(?:e|é)\s+|[=:]\s*|\s+)\d{3,6}\b/i,
  /\bchave\s+pix\b/i,
];

export function contemDadoSensivel(texto = '') {
  const limpo = String(texto || '').trim();
  if (!limpo) return false;
  return PADROES_DADO_SENSIVEL.some((re) => re.test(limpo));
}

export function sanitizarTextoExterno(texto = '') {
  return String(texto || '')
    .replace(/\b\d{3}\.?\d{3}\.?\d{3}-?\d{2}\b/g, '[CPF oculto]')
    .replace(/\b(?:\d[ -]*?){13,16}\b/g, '[Cartão oculto]')
    .replace(
      /\b(c[oó]digo(?:\s+de\s+seguran[çc]a|\s+de\s+verifica[çc][aã]o)?|otp|pin|token|senha)\s*(?:é|e|:|=)?\s*([A-Z0-9-]{4,10})\b/gi,
      '$1: [código oculto]'
    )
    .trim();
}
