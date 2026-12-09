import 'dotenv/config';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import qrcode from 'qrcode-terminal';
import { obterGeminiApiKey } from './src/config.js';
import { RepositorioAssistente } from './src/storage.js';
import { criarServidorAssistente, obterIpsLocais } from './src/server.js';

obterGeminiApiKey();

const PORTA = Number.parseInt(process.env.ASSISTENTE_PORT || process.env.PORT || '3456', 10) || 3456;
const HOST = process.env.ASSISTENTE_HOST || '0.0.0.0';
const USAR_TUNEL = process.argv.includes('--tunnel') || process.env.ASSISTENTE_TUNEL === 'true';

const repo = new RepositorioAssistente();
const TOKEN_ENV = (process.env.ASSISTENTE_TOKEN || '').trim();
const TOKEN = TOKEN_ENV || (USAR_TUNEL ? repo.obterOuCriarTokenSessao() : '');

const { server, fechar } = criarServidorAssistente({ repo, token: TOKEN });
let processoTunel = null;

function iniciarTunelCloudflare(porta, token) {
  console.log('🌐 Abrindo túnel HTTPS seguro (Cloudflare HTTP/2 para 4G) para o Android...');
  const proc = spawn('cloudflared', ['tunnel', '--protocol', 'http2', '--url', `http://127.0.0.1:${porta}`], {
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });

  let urlPublica = '';
  let qrImpresso = false;
  let timerFallback = null;

  const imprimirQrTunel = () => {
    if (qrImpresso || !urlPublica) return;
    qrImpresso = true;
    if (timerFallback) clearTimeout(timerFallback);
    console.log('\n==============================================================');
    console.log('🔒 LINK HTTPS SEGURO PRONTO PARA O ANDROID (Wi-Fi ou 4G/5G):');
    console.log(`📲 ${urlPublica}`);
    console.log('\n📷 Escaneie este QR Code no celular e toque em "Instalar app":');
    qrcode.generate(urlPublica, { small: true });
    console.log('==============================================================\n');
  };

  const processarSaida = (chunk) => {
    const txt = String(chunk || '');
    const match = txt.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/i);
    if (match && !urlPublica) {
      const sufixo = token ? `/?token=${encodeURIComponent(token)}` : '';
      urlPublica = `${match[0]}${sufixo}`;
      console.log('⏳ Túnel criado! Aguardando 10s para o DNS propagar antes do QR Code...');
      timerFallback = setTimeout(imprimirQrTunel, 10000);
    }
    if (urlPublica && /Registered tunnel connection/i.test(txt)) {
      if (timerFallback) clearTimeout(timerFallback);
      timerFallback = setTimeout(imprimirQrTunel, 8000);
    }
  };

  proc.stdout.on('data', processarSaida);
  proc.stderr.on('data', processarSaida);
  proc.on('error', (erro) => {
    console.error('⚠️  Não foi possível abrir o cloudflared:', erro.message);
    console.log('   Você ainda pode acessar pela rede Wi-Fi local acima.');
  });

  return proc;
}

server.on('error', (erro) => {
  if (erro?.code === 'EADDRINUSE') {
    console.error(`❌ A porta ${PORTA} já está em uso por outra janela aberta.`);
    console.error('   Feche a outra janela do assistente e tente novamente.');
    process.exit(1);
  }
  console.error('❌ Erro no servidor:', erro);
  process.exit(1);
});

server.listen(PORTA, HOST, () => {
  const ips = obterIpsLocais();
  const ipPrincipal = ips[0] || 'localhost';
  const sufixoToken = TOKEN ? `/?token=${encodeURIComponent(TOKEN)}` : '';
  const urlLocal = `http://localhost:${PORTA}${sufixoToken}`;
  const urlRede = `http://${ipPrincipal}:${PORTA}${sufixoToken}`;

  console.log('\n==============================================================');
  console.log(`🤖 ${repo.config.nomeAssistente.toUpperCase()} — MY Asistente (Android)`);
  console.log('==============================================================');
  console.log(`💻 No PC:      ${urlLocal}`);
  console.log(`📱 No Wi-Fi:   ${urlRede}`);
  if (ips.length > 1) {
    console.log(`🌐 Outros IPs: ${ips.slice(1).map((ip) => `http://${ip}:${PORTA}`).join(', ')}`);
  }

  if (USAR_TUNEL) {
    if (!TOKEN_ENV) {
      console.log('🛡️  Token persistente de segurança ativado (mantido entre reinícios).');
    }
    processoTunel = iniciarTunelCloudflare(PORTA, TOKEN);
  } else {
    console.log('\n📷 Escaneie o QR Code abaixo no Android (mesmo Wi-Fi):');
    qrcode.generate(urlRede, { small: true });
    console.log('💡 Para microfone + câmera + instalar app (PWA) com HTTPS no Android:');
    console.log('   Use "npm run android" ou dê duplo clique em iniciar-assistente-android.bat');
    console.log('==============================================================\n');
  }
});

async function encerrar() {
  console.log('\n👋 Encerrando assistente pessoal com segurança...');
  if (processoTunel && !processoTunel.killed) {
    processoTunel.kill();
  }
  await fechar();
  process.exit(0);
}

process.on('SIGINT', encerrar);
process.on('SIGTERM', encerrar);
