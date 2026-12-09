# MY Asistente

Assistente pessoal independente para Android com **carinha animada**, conversa por voz, câmera ao vivo, escuta ambiente, memória pessoal e lembretes automáticos.

## Como usar no Android

1. Dê duplo clique em **`iniciar-assistente-android.bat`** (ou rode `npm run android`).
2. Aguarde aparecer o **QR Code com link HTTPS seguro** no terminal.
3. Escaneie o QR Code no Android, abra no Chrome e toque no menu (`⋮`) -> **"Instalar aplicativo"**.

## Comandos

- `npm run android`: inicia o servidor + túnel HTTPS Cloudflare + QR Code com token automático.
- `npm start`: inicia apenas na rede Wi-Fi local.
- `npm test`: executa a suíte de testes automatizados.

## App Android Nativo (`android/`)

A pasta `android/` contém o projeto Kotlin nativo com:
- `AuraBackgroundService` (`ForegroundService` para rodar em segundo plano)
- `AlarmReceiver` + `AlarmManager` (alarmes exatos do sistema mesmo com a tela apagada)
- `SmsReceiver` (`READ_SMS` / `RECEIVE_SMS` enviando SMS para `/api/sms-android`)
- `AuraNotificationListener` (leitura nativa de notificações de WhatsApp/Gmail/Agenda para `/api/notificacao-android`)

Você pode compilar o `.apk` abrindo a pasta `android/` no **Android Studio** ou via GitHub Actions (`.github/workflows/build-apk.yml`).
