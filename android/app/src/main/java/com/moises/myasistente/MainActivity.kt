package com.moises.myasistente

import android.Manifest
import android.annotation.SuppressLint
import android.app.AlarmManager
import android.app.AlertDialog
import android.app.KeyguardManager
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.SearchManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.hardware.camera2.CameraManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.PowerManager
import android.provider.AlarmClock
import android.provider.ContactsContract
import android.provider.Settings
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import android.telecom.TelecomManager
import android.util.Base64
import android.view.WindowManager
import android.webkit.JavascriptInterface
import android.webkit.PermissionRequest
import android.webkit.WebChromeClient
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.app.ActivityCompat
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.text.Normalizer

class MainActivity : AppCompatActivity() {
    private lateinit var webView: WebView
    private lateinit var btnWake: Button
    private var comandoPendente: String? = null
    private var paginaCarregada = false
    private var falaRecognizer: SpeechRecognizer? = null
    private val audioExecutor = java.util.concurrent.Executors.newSingleThreadExecutor()

    private val launcherFotoCamera = registerForActivityResult(ActivityResultContracts.TakePicturePreview()) { bitmap ->
        if (bitmap == null) return@registerForActivityResult
        try {
            val out = ByteArrayOutputStream()
            bitmap.compress(Bitmap.CompressFormat.JPEG, 85, out)
            val b64 = Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP)
            val quoted = JSONObject.quote("data:image/jpeg;base64,$b64")
            webView.post {
                webView.evaluateJavascript("window.auraReceberFotoNativa && window.auraReceberFotoNativa($quoted);", null)
            }
        } catch (_: Exception) {
        }
    }

    inner class AndroidBridge {
        @JavascriptInterface
        fun abrirApp(nomeApp: String): Boolean {
            val alvoNorm = normalizar(nomeApp)
            if (alvoNorm.isBlank()) return false

            if (alvoNorm.contains("config")) {
                startActivity(Intent(Settings.ACTION_SETTINGS).apply { addFlags(Intent.FLAG_ACTIVITY_NEW_TASK) })
                return true
            }

            val aliases = mapOf(
                "zap" to "whatsapp",
                "whats" to "whatsapp",
                "agenda" to "calendar",
                "calendario" to "calendar",
                "email" to "gmail",
                "mapa" to "maps",
                "musica" to "spotify",
                "relogio" to "clock"
            )
            val busca = aliases[alvoNorm] ?: alvoNorm

            val pm = packageManager
            val apps = pm.getInstalledApplications(PackageManager.GET_META_DATA)
            var melhorPkg: String? = null

            for (app in apps) {
                val launch = pm.getLaunchIntentForPackage(app.packageName) ?: continue
                val label = normalizar(pm.getApplicationLabel(app).toString())
                val pkgNorm = normalizar(app.packageName)
                if (label == busca || label.contains(busca) || pkgNorm.contains(busca)) {
                    melhorPkg = launch.`package` ?: app.packageName
                    if (label == busca) break
                }
            }

            return if (melhorPkg != null) {
                val intent = pm.getLaunchIntentForPackage(melhorPkg)
                if (intent != null) {
                    intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                    startActivity(intent)
                    true
                } else false
            } else false
        }

        @JavascriptInterface
        fun abrirWhatsApp(alvo: String, mensagem: String): Boolean {
            val digits = alvo.replace(Regex("\\D"), "")
            val url = if (digits.length >= 8) {
                "https://api.whatsapp.com/send?phone=$digits&text=${Uri.encode(mensagem)}"
            } else {
                "https://api.whatsapp.com/send?text=${Uri.encode(mensagem.ifBlank { alvo })}"
            }
            val intent = Intent(Intent.ACTION_VIEW, Uri.parse(url)).apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            startActivity(intent)
            return true
        }

        @JavascriptInterface
        fun ligar(alvo: String): Boolean {
            var limpo = alvo.replace(Regex("[^\\d+]"), "")
            if (limpo.length < 7) {
                val encontrado = buscarNumeroContato(alvo)
                if (!encontrado.isNullOrBlank()) {
                    limpo = encontrado
                }
            }
            if (limpo.isBlank()) {
                runOnUiThread {
                    Toast.makeText(this@MainActivity, "Não achei o número de \"$alvo\" nos contatos.", Toast.LENGTH_SHORT).show()
                }
                return false
            }
            val temCall = ContextCompat.checkSelfPermission(this@MainActivity, Manifest.permission.CALL_PHONE) == PackageManager.PERMISSION_GRANTED
            val acao = if (temCall) Intent.ACTION_CALL else Intent.ACTION_DIAL
            val intent = Intent(acao, Uri.parse("tel:$limpo")).apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            return try {
                startActivity(intent)
                true
            } catch (_: Exception) {
                false
            }
        }

        @JavascriptInterface
        fun atenderLigacao(): Boolean {
            try {
                if (ContextCompat.checkSelfPermission(this@MainActivity, Manifest.permission.ANSWER_PHONE_CALLS) == PackageManager.PERMISSION_GRANTED) {
                    val tm = getSystemService(Context.TELECOM_SERVICE) as TelecomManager
                    @Suppress("DEPRECATION")
                    tm.acceptRingingCall()
                    return true
                }
            } catch (_: Exception) {
            }
            val svc = AuraAccessibilityService.instance
            if (svc != null) {
                if (svc.clicarPorTexto("Atender") || svc.clicarPorTexto("Aceitar") || svc.clicarPorTexto("Responder")) {
                    return true
                }
            }
            return false
        }

        @JavascriptInterface
        fun desligarLigacao(): Boolean {
            try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P &&
                    ContextCompat.checkSelfPermission(this@MainActivity, Manifest.permission.ANSWER_PHONE_CALLS) == PackageManager.PERMISSION_GRANTED
                ) {
                    val tm = getSystemService(Context.TELECOM_SERVICE) as TelecomManager
                    @Suppress("DEPRECATION")
                    if (tm.endCall()) return true
                }
            } catch (_: Exception) {
            }
            val svc = AuraAccessibilityService.instance
            if (svc != null) {
                if (svc.clicarPorTexto("Recusar") || svc.clicarPorTexto("Desligar") || svc.clicarPorTexto("Encerrar")) {
                    return true
                }
            }
            return false
        }

        @JavascriptInterface
        fun pesquisarGoogle(query: String): Boolean {
            val intent = Intent(Intent.ACTION_WEB_SEARCH).apply {
                putExtra(SearchManager.QUERY, query)
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            return try {
                startActivity(intent)
                true
            } catch (_: Exception) {
                startActivity(Intent(Intent.ACTION_VIEW, Uri.parse("https://www.google.com/search?q=${Uri.encode(query)}")).apply {
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                })
                true
            }
        }

        @JavascriptInterface
        fun definirAlarme(hora: Int, minuto: Int, titulo: String): Boolean {
            val intent = Intent(AlarmClock.ACTION_SET_ALARM).apply {
                putExtra(AlarmClock.EXTRA_HOUR, hora)
                putExtra(AlarmClock.EXTRA_MINUTES, minuto)
                putExtra(AlarmClock.EXTRA_MESSAGE, titulo.ifBlank { ConfigHelper.obterNomeAssistente(this@MainActivity) })
                putExtra(AlarmClock.EXTRA_SKIP_UI, true)
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            return try {
                startActivity(intent)
                true
            } catch (_: Exception) {
                false
            }
        }

        @JavascriptInterface
        fun definirTimer(segundos: Int, titulo: String): Boolean {
            val intent = Intent(AlarmClock.ACTION_SET_TIMER).apply {
                putExtra(AlarmClock.EXTRA_LENGTH, segundos.coerceAtLeast(1))
                putExtra(AlarmClock.EXTRA_MESSAGE, titulo.ifBlank { "Timer" })
                putExtra(AlarmClock.EXTRA_SKIP_UI, true)
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            return try {
                startActivity(intent)
                true
            } catch (_: Exception) {
                false
            }
        }

        @JavascriptInterface
        fun tocarYouTube(query: String): Boolean {
            val limpa = query.trim()
            if (limpa.isBlank()) return false
            val appIntent = Intent(Intent.ACTION_SEARCH).apply {
                setPackage("com.google.android.youtube")
                putExtra("query", limpa)
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            return try {
                startActivity(appIntent)
                true
            } catch (_: Exception) {
                startActivity(
                    Intent(
                        Intent.ACTION_VIEW,
                        Uri.parse("https://www.youtube.com/results?search_query=${Uri.encode(limpa)}")
                    ).apply { addFlags(Intent.FLAG_ACTIVITY_NEW_TASK) }
                )
                true
            }
        }

        @JavascriptInterface
        fun navegarMaps(destino: String): Boolean {
            val limpa = destino.trim()
            if (limpa.isBlank()) return false
            val gmmIntent = Intent(Intent.ACTION_VIEW, Uri.parse("google.navigation:q=${Uri.encode(limpa)}")).apply {
                setPackage("com.google.android.apps.maps")
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            return try {
                startActivity(gmmIntent)
                true
            } catch (_: Exception) {
                startActivity(
                    Intent(
                        Intent.ACTION_VIEW,
                        Uri.parse("https://www.google.com/maps/search/?api=1&query=${Uri.encode(limpa)}")
                    ).apply { addFlags(Intent.FLAG_ACTIVITY_NEW_TASK) }
                )
                true
            }
        }

        @JavascriptInterface
        fun enviarSms(numero: String, mensagem: String): Boolean {
            val limpo = numero.replace(Regex("[^\\d+]"), "")
            val intent = Intent(Intent.ACTION_SENDTO, Uri.parse("smsto:$limpo")).apply {
                putExtra("sms_body", mensagem)
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            return try {
                startActivity(intent)
                true
            } catch (_: Exception) {
                false
            }
        }

        @JavascriptInterface
        fun controlarLanterna(ligar: Boolean): Boolean {
            return try {
                val cm = getSystemService(Context.CAMERA_SERVICE) as CameraManager
                val camId = cm.cameraIdList.firstOrNull() ?: return false
                cm.setTorchMode(camId, ligar)
                true
            } catch (_: Exception) {
                false
            }
        }

        @JavascriptInterface
        fun acaoSistema(acao: String): Boolean {
            val svc = AuraAccessibilityService.instance ?: return false
            return svc.executarAcao(acao)
        }

        @JavascriptInterface
        fun clicarTextoNaTela(texto: String): Boolean {
            val svc = AuraAccessibilityService.instance ?: return false
            return svc.clicarPorTexto(texto)
        }

        @JavascriptInterface
        fun lerTextoTela(): String {
            return AuraAccessibilityService.instance?.lerTextoDaTela() ?: ""
        }

        @JavascriptInterface
        fun definirNomeAssistente(nome: String) {
            val atual = ConfigHelper.obterNomeAssistente(this@MainActivity)
            val novo = nome.trim()
            if (novo.isBlank() || novo == atual) return
            ConfigHelper.salvarNomeAssistente(this@MainActivity, novo)
            runOnUiThread {
                val intent = Intent(this@MainActivity, AuraBackgroundService::class.java).apply {
                    action = AuraBackgroundService.ACTION_UPDATE_NAME
                }
                ContextCompat.startForegroundService(this@MainActivity, intent)
            }
        }

        @JavascriptInterface
        fun iniciarFalaNativa() {
            runOnUiThread { comecarReconhecimentoFalaNoApp() }
        }

        @JavascriptInterface
        fun pararFalaNativa() {
            runOnUiThread { encerrarReconhecimentoFalaNoApp(notificarCancelado = true) }
        }

        @JavascriptInterface
        fun definirTelaLigada(ligar: Boolean) {
            runOnUiThread {
                if (ligar) {
                    window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
                } else {
                    window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
                }
            }
        }

        @JavascriptInterface
        fun abrirPermissoes() {
            runOnUiThread { abrirMenuPermissoes() }
        }

        @JavascriptInterface
        fun abrirConfigServidor() {
            runOnUiThread { abrirConfiguracaoServidor() }
        }

        @JavascriptInterface
        fun testarAlertaNativo() {
            runOnUiThread { dispararNotificacaoTesteNativa() }
        }

        @JavascriptInterface
        fun tirarFotoNativa() {
            runOnUiThread {
                if (ContextCompat.checkSelfPermission(this@MainActivity, Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED) {
                    pedirPermissoesBasicas()
                    Toast.makeText(this@MainActivity, "Libere a câmera e toque em Ver novamente.", Toast.LENGTH_SHORT).show()
                    return@runOnUiThread
                }
                try {
                    launcherFotoCamera.launch(null)
                } catch (_: Exception) {
                    Toast.makeText(this@MainActivity, "Não consegui abrir a câmera.", Toast.LENGTH_SHORT).show()
                }
            }
        }

        @JavascriptInterface
        fun testarPermissoesAutomatico() {
            runOnUiThread { testarELevarParaProximaPermissao() }
        }

        @JavascriptInterface
        fun obterStatus(): String {
            return JSONObject().apply {
                put("nativo", true)
                put("wakeWordAtivo", ConfigHelper.isWakeWordAtivo(this@MainActivity))
                put("acessibilidadeAtiva", AuraAccessibilityService.instance != null)
                put("nomeAssistente", ConfigHelper.obterNomeAssistente(this@MainActivity))
            }.toString()
        }

        private fun normalizar(s: String): String {
            return Normalizer.normalize(s, Normalizer.Form.NFD)
                .replace(Regex("[\\u0300-\\u036f]"), "")
                .lowercase()
                .trim()
        }

        private fun buscarNumeroContato(nomeBuscado: String): String? {
            if (ContextCompat.checkSelfPermission(this@MainActivity, Manifest.permission.READ_CONTACTS) != PackageManager.PERMISSION_GRANTED) {
                return null
            }
            val alvoNorm = normalizar(nomeBuscado)
            if (alvoNorm.isBlank()) return null
            return try {
                val cursor = contentResolver.query(
                    ContactsContract.CommonDataKinds.Phone.CONTENT_URI,
                    arrayOf(
                        ContactsContract.CommonDataKinds.Phone.DISPLAY_NAME,
                        ContactsContract.CommonDataKinds.Phone.NUMBER
                    ),
                    null,
                    null,
                    null
                ) ?: return null

                var numeroParcial: String? = null
                cursor.use { c ->
                    val idxNome = c.getColumnIndex(ContactsContract.CommonDataKinds.Phone.DISPLAY_NAME)
                    val idxNum = c.getColumnIndex(ContactsContract.CommonDataKinds.Phone.NUMBER)
                    while (c.moveToNext()) {
                        val nome = if (idxNome >= 0) normalizar(c.getString(idxNome) ?: "") else ""
                        val num = if (idxNum >= 0) (c.getString(idxNum) ?: "").replace(Regex("[^\\d+]"), "") else ""
                        if (num.length < 7) continue
                        if (nome == alvoNorm) return num
                        if (numeroParcial == null && (nome.contains(alvoNorm) || alvoNorm.contains(nome))) {
                            numeroParcial = num
                        }
                    }
                }
                numeroParcial
            } catch (_: Exception) {
                null
            }
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
            setShowWhenLocked(true)
            setTurnScreenOn(true)
        }

        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(0xFF060913.toInt())
        }

        val barra = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            setPadding(12, 10, 12, 6)
            setBackgroundColor(0xFF0B1121.toInt())
        }

        val btnServer = Button(this).apply {
            text = "🌐 Servidor"
            textSize = 11f
            isAllCaps = false
            minWidth = 0
            minimumWidth = 0
            setPadding(6, 6, 6, 6)
            setSingleLine(true)
            setOnClickListener { abrirConfiguracaoServidor() }
        }

        val btnFalarTopo = Button(this).apply {
            text = "🎙️ Falar"
            textSize = 11f
            isAllCaps = false
            minWidth = 0
            minimumWidth = 0
            setPadding(6, 6, 6, 6)
            setSingleLine(true)
            setOnClickListener { comecarReconhecimentoFalaNoApp() }
        }

        btnWake = Button(this).apply {
            textSize = 11f
            isAllCaps = false
            minWidth = 0
            minimumWidth = 0
            setPadding(6, 6, 6, 6)
            setSingleLine(true)
            setOnClickListener { alternarEscuta24h() }
        }
        atualizarBotaoEscuta24h()

        val btnPermissoes = Button(this).apply {
            text = "🔔 Permissões"
            textSize = 11f
            isAllCaps = false
            minWidth = 0
            minimumWidth = 0
            setPadding(6, 6, 6, 6)
            setSingleLine(true)
            setOnClickListener { abrirMenuPermissoes() }
        }

        barra.addView(btnServer, LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f))
        barra.addView(btnFalarTopo, LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 0.9f))
        barra.addView(btnWake, LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f))
        barra.addView(btnPermissoes, LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1.1f))

        webView = WebView(this).apply {
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            settings.mediaPlaybackRequiresUserGesture = false
            addJavascriptInterface(AndroidBridge(), "AuraNativa")
            webViewClient = object : WebViewClient() {
                override fun onPageFinished(view: WebView?, url: String?) {
                    super.onPageFinished(view, url)
                    paginaCarregada = true
                    comandoPendente?.let { cmd ->
                        comandoPendente = null
                        entregarComandoAoWebView(cmd)
                    }
                }
            }
            webChromeClient = object : WebChromeClient() {
                override fun onPermissionRequest(request: PermissionRequest) {
                    runOnUiThread { request.grant(request.resources) }
                }
            }
        }

        root.addView(barra, LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT,
            LinearLayout.LayoutParams.WRAP_CONTENT
        ))
        root.addView(webView, LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT,
            0,
            1f
        ))

        setContentView(root)

        pedirPermissoesBasicas()
        iniciarServicoSegundoPlano()
        verificarIntentComando(intent)
        webView.loadUrl(ConfigHelper.obterUrlWebView(this))
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        verificarIntentComando(intent)
    }

    private fun verificarIntentComando(intent: Intent?) {
        if (intent?.hasExtra(AuraBackgroundService.EXTRA_COMANDO_VOZ) == true) {
            val cmd = intent.getStringExtra(AuraBackgroundService.EXTRA_COMANDO_VOZ) ?: ""
            intent.removeExtra(AuraBackgroundService.EXTRA_COMANDO_VOZ)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                try {
                    val km = getSystemService(Context.KEYGUARD_SERVICE) as KeyguardManager
                    km.requestDismissKeyguard(this, null)
                } catch (_: Exception) {
                }
            }
            entregarComandoAoWebView(cmd)
        }
    }

    private fun entregarComandoAoWebView(cmd: String) {
        if (!::webView.isInitialized || !paginaCarregada) {
            comandoPendente = cmd
            return
        }
        val escaped = JSONObject.quote(cmd)
        webView.post {
            webView.evaluateJavascript("window.auraReceberComandoVoz && window.auraReceberComandoVoz($escaped);", null)
        }
    }

    private fun atualizarBotaoEscuta24h() {
        val ativo = ConfigHelper.isWakeWordAtivo(this)
        btnWake.text = if (ativo) "👂 24h: ON" else "👂 24h: OFF"
    }

    private fun alternarEscuta24h() {
        val novoEstado = !ConfigHelper.isWakeWordAtivo(this)
        ConfigHelper.salvarWakeWordAtivo(this, novoEstado)
        atualizarBotaoEscuta24h()
        val intent = Intent(this, AuraBackgroundService::class.java).apply {
            action = AuraBackgroundService.ACTION_TOGGLE_WAKE
        }
        ContextCompat.startForegroundService(this, intent)
        val nome = ConfigHelper.obterNomeAssistente(this)
        Toast.makeText(
            this,
            if (novoEstado) "Escuta silenciosa para '$nome' ligada!" else "Escuta 24h desligada.",
            Toast.LENGTH_SHORT
        ).show()
    }

    private fun comecarReconhecimentoFalaNoApp(tentativa: Int = 0) {
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            pedirPermissoesBasicas()
            atualizarEstadoEscutaWebView(false, "Permita o microfone para conversar por voz.")
            return
        }
        if (!SpeechRecognizer.isRecognitionAvailable(this)) {
            atualizarEstadoEscutaWebView(false, "Reconhecimento de voz não disponível neste aparelho.")
            return
        }

        atualizarEstadoEscutaWebView(true, "")
        audioExecutor.execute {
            AuraBackgroundService.pausarEscutaSincrono()
            try {
                Thread.sleep(260L)
            } catch (_: InterruptedException) {
            }
            runOnUiThread {
                if (isFinishing || isDestroyed) return@runOnUiThread
                try {
                    falaRecognizer?.destroy()
                    val sr = SpeechRecognizer.createSpeechRecognizer(this)
                    falaRecognizer = sr
                    sr.setRecognitionListener(object : RecognitionListener {
                        override fun onReadyForSpeech(params: Bundle?) {}
                        override fun onBeginningOfSpeech() {}
                        override fun onRmsChanged(rmsdB: Float) {}
                        override fun onBufferReceived(buffer: ByteArray?) {}
                        override fun onEndOfSpeech() {}
                        override fun onEvent(eventType: Int, params: Bundle?) {}

                        override fun onPartialResults(partialResults: Bundle?) {
                            val txt = partialResults?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull() ?: ""
                            if (txt.isNotBlank()) atualizarEstadoEscutaWebView(true, txt)
                        }

                        override fun onResults(results: Bundle?) {
                            val txt = results?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull()?.trim() ?: ""
                            encerrarReconhecimentoFalaNoApp(notificarCancelado = false)
                            if (txt.isNotBlank()) {
                                atualizarEstadoEscutaWebView(false, "")
                                entregarComandoAoWebView(txt)
                            } else {
                                atualizarEstadoEscutaWebView(false, "Não entendi o que você disse.")
                            }
                        }

                        override fun onError(error: Int) {
                            if (tentativa == 0 && (error == SpeechRecognizer.ERROR_AUDIO || error == SpeechRecognizer.ERROR_RECOGNIZER_BUSY)) {
                                try {
                                    falaRecognizer?.destroy()
                                } catch (_: Exception) {
                                }
                                falaRecognizer = null
                                webView.postDelayed({ comecarReconhecimentoFalaNoApp(tentativa = 1) }, 350L)
                                return
                            }
                            encerrarReconhecimentoFalaNoApp(notificarCancelado = false)
                            val msg = when (error) {
                                SpeechRecognizer.ERROR_NO_MATCH, SpeechRecognizer.ERROR_SPEECH_TIMEOUT -> "Não ouvi nenhuma fala. Tente falar mais perto."
                                SpeechRecognizer.ERROR_AUDIO, SpeechRecognizer.ERROR_RECOGNIZER_BUSY -> "Microfone ocupado pelo sistema. Tente tocar em Falar de novo."
                                SpeechRecognizer.ERROR_NETWORK, SpeechRecognizer.ERROR_NETWORK_TIMEOUT -> "Sem internet para transcrever voz agora."
                                else -> "Não consegui ouvir agora (erro $error)."
                            }
                            atualizarEstadoEscutaWebView(false, msg)
                        }
                    })

                    val recIntent = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
                        putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
                        putExtra(RecognizerIntent.EXTRA_LANGUAGE, "pt-BR")
                        putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true)
                        putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1)
                    }
                    sr.startListening(recIntent)
                } catch (_: Exception) {
                    encerrarReconhecimentoFalaNoApp(notificarCancelado = false)
                    atualizarEstadoEscutaWebView(false, "Erro ao abrir o microfone.")
                }
            }
        }
    }

    private fun encerrarReconhecimentoFalaNoApp(notificarCancelado: Boolean) {
        try {
            falaRecognizer?.destroy()
        } catch (_: Exception) {
        }
        falaRecognizer = null
        try {
            ContextCompat.startForegroundService(this, Intent(this, AuraBackgroundService::class.java).apply {
                action = AuraBackgroundService.ACTION_RESUME_WAKE
            })
        } catch (_: Exception) {
        }
        if (notificarCancelado) {
            atualizarEstadoEscutaWebView(false, "")
        }
    }

    private fun atualizarEstadoEscutaWebView(ativo: Boolean, texto: String) {
        val quoted = JSONObject.quote(texto)
        webView.post {
            webView.evaluateJavascript("window.auraEstadoEscutaNativa && window.auraEstadoEscutaNativa($ativo, $quoted);", null)
        }
    }

    override fun onStop() {
        super.onStop()
        if (falaRecognizer == null && ConfigHelper.isWakeWordAtivo(this)) {
            try {
                ContextCompat.startForegroundService(this, Intent(this, AuraBackgroundService::class.java).apply {
                    action = AuraBackgroundService.ACTION_RESUME_WAKE
                })
            } catch (_: Exception) {
            }
        }
    }

    override fun onDestroy() {
        audioExecutor.shutdownNow()
        try {
            falaRecognizer?.destroy()
        } catch (_: Exception) {
        }
        falaRecognizer = null
        super.onDestroy()
    }

    private fun pedirPermissoesBasicas() {
        val perms = mutableListOf(
            Manifest.permission.RECORD_AUDIO,
            Manifest.permission.CAMERA,
            Manifest.permission.RECEIVE_SMS,
            Manifest.permission.READ_SMS,
            Manifest.permission.READ_CONTACTS,
            Manifest.permission.CALL_PHONE,
            Manifest.permission.ANSWER_PHONE_CALLS,
            Manifest.permission.READ_PHONE_STATE
        )
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            perms.add(Manifest.permission.POST_NOTIFICATIONS)
        }
        val faltando = perms.filter {
            ContextCompat.checkSelfPermission(this, it) != PackageManager.PERMISSION_GRANTED
        }
        if (faltando.isNotEmpty()) {
            ActivityCompat.requestPermissions(this, faltando.toTypedArray(), 201)
        }
    }

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        if (requestCode == 201) {
            iniciarServicoSegundoPlano()
        }
    }

    private fun iniciarServicoSegundoPlano() {
        val intent = Intent(this, AuraBackgroundService::class.java)
        ContextCompat.startForegroundService(this, intent)
    }

    private fun dispararNotificacaoTesteNativa() {
        val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        val chId = "aura_alertas_teste"
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val ch = NotificationChannel(chId, "Alertas e Lembretes", NotificationManager.IMPORTANCE_HIGH)
            nm.createNotificationChannel(ch)
        }
        val nome = ConfigHelper.obterNomeAssistente(this)
        val notif = NotificationCompat.Builder(this, chId)
            .setSmallIcon(android.R.drawable.ic_btn_speak_now)
            .setContentTitle("🔔 Teste de Alarme — $nome")
            .setContentText("Alertas em segundo plano funcionando perfeitamente no seu Android!")
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setAutoCancel(true)
            .build()
        nm.notify(1009, notif)
    }

    private fun abrirConfiguracaoServidor() {
        val container = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(42, 24, 42, 8)
        }
        val lblUrl = TextView(this).apply {
            text = "Endereço (URL do servidor ou nuvem):"
            textSize = 13f
        }
        val inputUrl = EditText(this).apply {
            setText(ConfigHelper.obterBaseUrl(this@MainActivity))
            hint = "http://192.168.0.11:3456 ou https://..."
        }
        val lblToken = TextView(this).apply {
            text = "Token de acesso (veja no terminal do PC ou ?token=...):"
            textSize = 13f
            setPadding(0, 18, 0, 0)
        }
        val inputToken = EditText(this).apply {
            setText(ConfigHelper.obterToken(this@MainActivity))
            hint = "Ex: bb05ceb55c4c..."
        }
        container.addView(lblUrl)
        container.addView(inputUrl)
        container.addView(lblToken)
        container.addView(inputToken)

        AlertDialog.Builder(this)
            .setTitle("Conectar ao servidor")
            .setView(container)
            .setPositiveButton("Salvar e Conectar") { _, _ ->
                ConfigHelper.salvarUrlEToken(this, inputUrl.text.toString(), inputToken.text.toString())
                paginaCarregada = false
                webView.loadUrl(ConfigHelper.obterUrlWebView(this))
                iniciarServicoSegundoPlano()
            }
            .setNegativeButton("Cancelar", null)
            .show()
    }

    private fun temPermissoesBasicas(): Boolean {
        val perms = mutableListOf(
            Manifest.permission.RECORD_AUDIO,
            Manifest.permission.CAMERA,
            Manifest.permission.RECEIVE_SMS,
            Manifest.permission.READ_SMS,
            Manifest.permission.READ_CONTACTS,
            Manifest.permission.CALL_PHONE,
            Manifest.permission.ANSWER_PHONE_CALLS,
            Manifest.permission.READ_PHONE_STATE
        )
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            perms.add(Manifest.permission.POST_NOTIFICATIONS)
        }
        return perms.all {
            ContextCompat.checkSelfPermission(this, it) == PackageManager.PERMISSION_GRANTED
        }
    }

    private fun temLeitorNotificacoes(): Boolean {
        val enabled = Settings.Secure.getString(contentResolver, "enabled_notification_listeners") ?: ""
        return enabled.contains(packageName)
    }

    private fun temAlarmeExato(): Boolean {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) return true
        val am = getSystemService(Context.ALARM_SERVICE) as AlarmManager
        return am.canScheduleExactAlarms()
    }

    private fun temBateriaLivre(): Boolean {
        val pm = getSystemService(POWER_SERVICE) as PowerManager
        return pm.isIgnoringBatteryOptimizations(packageName)
    }

    private fun temSobreposicao(): Boolean {
        return Settings.canDrawOverlays(this)
    }

    private fun temAcessibilidade(): Boolean {
        if (AuraAccessibilityService.instance != null) return true
        val enabled = Settings.Secure.getString(contentResolver, Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES) ?: ""
        return enabled.contains(packageName)
    }

    private fun abrirPermissaoPorIndice(idx: Int) {
        when (idx) {
            0 -> {
                if (!temPermissoesBasicas()) {
                    pedirPermissoesBasicas()
                } else {
                    Toast.makeText(this, "✅ Microfone, Câmera, SMS e Notificações já liberados!", Toast.LENGTH_SHORT).show()
                }
            }
            1 -> {
                Toast.makeText(this, "Ative 'Aura - Leitor de Notificações'", Toast.LENGTH_LONG).show()
                startActivity(Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS))
            }
            2 -> if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                startActivity(Intent(Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM).apply {
                    data = Uri.parse("package:$packageName")
                })
            } else {
                Toast.makeText(this, "✅ Já liberado nesta versão do Android.", Toast.LENGTH_SHORT).show()
            }
            3 -> {
                if (!temBateriaLivre()) {
                    startActivity(Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS).apply {
                        data = Uri.parse("package:$packageName")
                    })
                } else {
                    Toast.makeText(this, "✅ Bateria já configurada sem restrições!", Toast.LENGTH_SHORT).show()
                }
            }
            4 -> {
                if (!temSobreposicao()) {
                    startActivity(Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION).apply {
                        data = Uri.parse("package:$packageName")
                    })
                } else {
                    Toast.makeText(this, "✅ Sobreposição já ativada!", Toast.LENGTH_SHORT).show()
                }
            }
            5 -> {
                Toast.makeText(this, "Procure e ative 'Aura - Controle Total do Celular'", Toast.LENGTH_LONG).show()
                startActivity(Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS))
            }
        }
    }

    private fun testarELevarParaProximaPermissao() {
        val pendentes = listOf(
            Triple(0, temPermissoesBasicas(), "Microfone, Câmera, SMS e Notificações"),
            Triple(1, temLeitorNotificacoes(), "Ler notificações (WhatsApp / Bancos / Gmail)"),
            Triple(2, temAlarmeExato(), "Permitir alarmes exatos"),
            Triple(3, temBateriaLivre(), "Ignorar otimização de bateria"),
            Triple(4, temSobreposicao(), "Aparecer sobre outros apps"),
            Triple(5, temAcessibilidade(), "Acessibilidade (controle total do celular)")
        )
        val primeiraFaltando = pendentes.firstOrNull { !it.second }
        if (primeiraFaltando == null) {
            Toast.makeText(this, "🎉 Tudo certo! Todas as 6 permissões estão liberadas!", Toast.LENGTH_LONG).show()
            abrirMenuPermissoes()
            return
        }
        Toast.makeText(this, "Falta: ${primeiraFaltando.third}. Abrindo agora para você aceitar!", Toast.LENGTH_LONG).show()
        abrirPermissaoPorIndice(primeiraFaltando.first)
    }

    private fun abrirMenuPermissoes() {
        fun marca(ok: Boolean) = if (ok) "✅" else "❌ FALTA"
        val faltandoCount = listOf(
            temPermissoesBasicas(),
            temLeitorNotificacoes(),
            temAlarmeExato(),
            temBateriaLivre(),
            temSobreposicao(),
            temAcessibilidade()
        ).count { !it }

        val opcoes = arrayOf(
            "${marca(temPermissoesBasicas())} 1. Microfone, Câmera, SMS e Notificações",
            "${marca(temLeitorNotificacoes())} 2. Ler notificações (WhatsApp / Bancos / Gmail)",
            "${marca(temAlarmeExato())} 3. Permitir alarmes exatos",
            "${marca(temBateriaLivre())} 4. Ignorar otimização de bateria (24h)",
            "${marca(temSobreposicao())} 5. Aparecer sobre outros apps (tela apagada)",
            "${marca(temAcessibilidade())} 6. Acessibilidade (clicar, voltar, rolar, ler tela)"
        )

        val builder = AlertDialog.Builder(this)
            .setTitle(
                if (faltandoCount == 0) "🎉 Todas as permissões liberadas!"
                else "Permissões ($faltandoCount faltando)"
            )
            .setItems(opcoes) { _, which -> abrirPermissaoPorIndice(which) }

        if (faltandoCount > 0) {
            builder.setPositiveButton("🚀 Ir para a próxima que falta") { _, _ ->
                testarELevarParaProximaPermissao()
            }
        } else {
            builder.setPositiveButton("OK", null)
        }
        builder.setNegativeButton("Fechar", null).show()
    }
}
