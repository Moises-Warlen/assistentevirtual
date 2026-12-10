(() => {
  const $ = (id) => document.getElementById(id);

  const elApp = $('app');
  const elName = $('assistantName');
  const elStatus = $('statusLabel');
  const elBadge = $('badgeLembretes');
  const elFaceContainer = $('faceContainer');
  const elEyesGroup = $('eyesGroup');
  const elPupilLeft = $('pupilLeft');
  const elPupilRight = $('pupilRight');
  const elMouthPath = $('mouthPath');
  const elTapHint = $('tapHint');
  const elToasts = $('actionToasts');
  const elUserTranscript = $('userTranscript');
  const elAssistantSpeech = $('assistantSpeech');
  const elBannerHttps = $('bannerHttps');

  const elAlarmCard = $('alarmCard');
  const elAlarmTitle = $('alarmTitle');
  const elAlarmSub = $('alarmSub');

  const elCameraCard = $('cameraCard');
  const elCameraVideo = $('cameraVideo');
  const elCameraCanvas = $('cameraCanvas');

  const elTextForm = $('textForm');
  const elTextInput = $('textInput');

  const btnTalk = $('btnTalk');
  const elTalkIcon = $('talkIcon');
  const btnMudo = $('btnMudo');
  const elMudoIcon = $('mudoIcon');
  const btnCamera = $('btnCamera');
  const btnHandsFree = $('btnHandsFree');
  const btnAmbient = $('btnAmbient');
  const btnKeyboard = $('btnKeyboard');
  const btnBriefing = $('btnBriefing');
  const btnDrawer = $('btnDrawer');
  const btnCloseDrawer = $('btnCloseDrawer');
  const elDrawer = $('drawer');
  const elDrawerBackdrop = $('drawerBackdrop');

  const state = {
    dados: null,
    modoEstado: 'idle', // idle | listening | thinking | speaking | ambient
    expressao: 'neutro',
    maosLivres: false,
    escutaAmbiente: false,
    mudo: localStorage.getItem('assistente_mudo') === 'true',
    cameraAtiva: false,
    cameraFacing: 'environment',
    cameraStream: null,
    recognition: null,
    ambientRecognition: null,
    mediaRecorder: null,
    audioChunks: [],
    gravandoFallback: false,
    enviando: false,
    vozes: [],
    wakeLock: null,
    eventSource: null,
    audioPlayer: new Audio(),
    audioCtx: null,
    audioDesbloqueado: false,
    abortVoz: null,
    ultimoTextoFalado: '',
    ultimaFalaFimMs: 0,
    ultimaAtividadeMs: Date.now(),
    alertaAtualId: null,
    alertasExibidos: new Set(),
    token: new URLSearchParams(window.location.search).get('token') || localStorage.getItem('assistente_token') || '',
  };

  if (new URLSearchParams(window.location.search).get('token')) {
    localStorage.setItem('assistente_token', state.token);
  }

  // ==================== UTILITÁRIOS DE API & ÁUDIO ====================

  async function api(path, options = {}) {
    const headers = { ...(options.headers || {}) };
    if (options.body && !headers['Content-Type']) {
      headers['Content-Type'] = 'application/json';
    }
    if (state.token) {
      headers['X-Assistente-Token'] = state.token;
    }
    const resp = await fetch(path, { ...options, headers });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) {
      throw new Error(data?.erro || `Erro HTTP ${resp.status}`);
    }
    return data;
  }

  function desbloquearAudio() {
    if (state.audioDesbloqueado) return;
    state.audioDesbloqueado = true;
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (AudioCtx && !state.audioCtx) {
        state.audioCtx = new AudioCtx();
      }
      if (state.audioCtx && state.audioCtx.state === 'suspended') {
        state.audioCtx.resume().catch(() => {});
      }
      // Silêncio mínimo para destravar reprodução automática no Chrome Android
      state.audioPlayer.src = 'data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA';
      state.audioPlayer.play().catch(() => {});
    } catch {
      // ignora
    }
  }

  function tocarSomAlarme() {
    if (state.mudo) return;
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      if (!state.audioCtx) state.audioCtx = new AudioCtx();
      if (state.audioCtx.state === 'suspended') {
        state.audioCtx.resume().catch(() => {});
      }
      const ctx = state.audioCtx;
      const agora = ctx.currentTime;
      const notas = [587.33, 783.99, 987.77, 1174.66];
      notas.forEach((freq, idx) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, agora + idx * 0.14);
        gain.gain.setValueAtTime(0.001, agora + idx * 0.14);
        gain.gain.exponentialRampToValueAtTime(0.22, agora + idx * 0.14 + 0.03);
        gain.gain.exponentialRampToValueAtTime(0.001, agora + idx * 0.14 + 0.35);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(agora + idx * 0.14);
        osc.stop(agora + idx * 0.14 + 0.38);
      });
    } catch {
      // ignora
    }
  }

  function tocarSomDespertar() {
    if (state.mudo) return;
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      if (!state.audioCtx) state.audioCtx = new AudioCtx();
      if (state.audioCtx.state === 'suspended') {
        state.audioCtx.resume().catch(() => {});
      }
      const ctx = state.audioCtx;
      const agora = ctx.currentTime;
      [523.25, 783.99].forEach((freq, idx) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, agora + idx * 0.09);
        gain.gain.setValueAtTime(0.001, agora + idx * 0.09);
        gain.gain.exponentialRampToValueAtTime(0.16, agora + idx * 0.09 + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.001, agora + idx * 0.09 + 0.22);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(agora + idx * 0.09);
        osc.stop(agora + idx * 0.09 + 0.24);
      });
    } catch {
      // ignora
    }
  }

  // ==================== ANIMAÇÃO DA CARINHA ====================

  const MOUTH_PATHS = {
    neutro: 'M 134 210 Q 160 227 186 210',
    feliz: 'M 128 206 Q 160 238 192 206',
    carinhoso: 'M 132 208 Q 146 224 160 214 Q 174 224 188 208',
    pensando: 'M 140 216 Q 158 210 178 218',
    surpreso: 'M 148 216 A 12 12 0 1 0 172 216 A 12 12 0 1 0 148 216',
    alerta: 'M 134 221 Q 160 205 186 221',
    focado: 'M 138 214 L 182 214',
    dormindo: 'M 148 216 Q 160 220 172 216',
  };

  function definirEstadoVisual(novoEstado, legendaStatus = '') {
    state.modoEstado = novoEstado;
    elApp.dataset.estado = novoEstado;
    if (novoEstado !== 'idle') {
      state.ultimaAtividadeMs = Date.now();
    }

    const nome = state.dados?.config?.nomeAssistente || 'Aura';
    const rotulos = {
      idle: 'Pronta pra conversar',
      listening: 'Te ouvindo...',
      thinking: 'Pensando...',
      speaking: 'Falando...',
      ambient: `Diga "${nome}" para chamar`,
    };
    elStatus.textContent = legendaStatus || rotulos[novoEstado] || 'Online';

    const gravando = novoEstado === 'listening';
    btnTalk.classList.toggle('recording', gravando);
    elTalkIcon.textContent = gravando ? '⏹️' : novoEstado === 'speaking' ? '🔊' : '🎙️';
    elTapHint.textContent = gravando
      ? 'Toque para enviar'
      : novoEstado === 'speaking'
      ? 'Toque para interromper'
      : state.escutaAmbiente
      ? `Chame "${nome}" ou toque para falar`
      : 'Toque na carinha para falar';
  }

  function definirExpressao(expr = 'neutro') {
    state.expressao = expr;
    elApp.dataset.expressao = expr;
    elMouthPath.setAttribute('d', MOUTH_PATHS[expr] || MOUTH_PATHS.neutro);
  }

  function moverPupilas(x = 0, y = 0) {
    const t = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`;
    if (elPupilLeft) elPupilLeft.style.transform = t;
    if (elPupilRight) elPupilRight.style.transform = t;
    elEyesGroup.style.transform = `translate(${(x * 0.35).toFixed(1)}px, ${(y * 0.35).toFixed(1)}px)`;
  }

  function iniciarVidaDaCarinha() {
    const agendarPiscada = () => {
      const espera = 2200 + Math.random() * 3400;
      setTimeout(() => {
        if (state.expressao !== 'feliz' && state.expressao !== 'carinhoso' && state.expressao !== 'dormindo') {
          elFaceContainer.classList.add('blinking');
          setTimeout(() => elFaceContainer.classList.remove('blinking'), 150);
        }
        agendarPiscada();
      }, espera);
    };
    agendarPiscada();

    setInterval(() => {
      const ociosoMs = Date.now() - state.ultimaAtividadeMs;
      if (state.modoEstado === 'idle' && ociosoMs > 45000) {
        if (state.expressao !== 'dormindo') {
          definirExpressao('dormindo');
          elStatus.textContent = 'Cochilando... toque para acordar';
        }
        moverPupilas(0, 0);
        return;
      }

      if (state.modoEstado === 'thinking') {
        moverPupilas(7 + (Math.random() - 0.5) * 4, -7 + (Math.random() - 0.5) * 3);
      } else if (state.modoEstado === 'idle' || state.modoEstado === 'ambient') {
        moverPupilas((Math.random() - 0.5) * 10, (Math.random() - 0.5) * 6);
      } else {
        moverPupilas(0, 0);
      }
    }, 2400);
  }

  function mostrarToast(texto, tipo = 'lembrete') {
    const pill = document.createElement('span');
    pill.className = `toast-pill ${tipo === 'memoria' ? 'mem' : ''}`;
    pill.textContent = texto;
    elToasts.appendChild(pill);
    setTimeout(() => pill.remove(), 6500);
  }

  // ==================== VOZ NATURAL (NEURAL + FALLBACK CELULAR) ====================

  function carregarVozes() {
    if (!('speechSynthesis' in window)) return;
    const lista = window.speechSynthesis.getVoices() || [];
    state.vozes = lista;

    const select = $('cfgVoz');
    if (!select) return;
    select.innerHTML = '';

    const ptVozes = lista.filter((v) => /^pt/i.test(v.lang));
    const ordenadas = ptVozes.length ? ptVozes : lista;

    const optAuto = document.createElement('option');
    optAuto.value = '';
    optAuto.textContent = 'Automática (Português BR)';
    select.appendChild(optAuto);

    for (const v of ordenadas) {
      const opt = document.createElement('option');
      opt.value = v.name;
      opt.textContent = `${v.name} (${v.lang})`;
      select.appendChild(opt);
    }

    if (state.dados?.config?.vozPreferida) {
      select.value = state.dados.config.vozPreferida;
    }
  }

  function escolherVozPtBr() {
    const preferida = state.dados?.config?.vozPreferida;
    if (preferida) {
      const exata = state.vozes.find((v) => v.name === preferida);
      if (exata) return exata;
    }
    const ptBr = state.vozes.filter((v) => /^pt[-_]BR/i.test(v.lang));
    return (
      ptBr.find((v) => /google|natural|neural|luciana|francisca/i.test(v.name)) ||
      ptBr[0] ||
      state.vozes.find((v) => /^pt/i.test(v.lang)) ||
      null
    );
  }

  function pausarEscutaAmbienteTemporariamente() {
    if (state.ambientRecognition) {
      try {
        state.ambientRecognition.onend = null;
        state.ambientRecognition.stop();
      } catch {
        // ignora
      }
      state.ambientRecognition = null;
    }
  }

  function retomarEscutaAmbienteSeAtiva() {
    if (state.escutaAmbiente && !state.ambientRecognition && state.modoEstado !== 'speaking') {
      setTimeout(() => {
        if (state.escutaAmbiente && !state.ambientRecognition && state.modoEstado !== 'speaking') {
          definirEstadoVisual('ambient');
          iniciarCicloEscutaAmbiente();
        }
      }, 900);
    }
  }

  function pararFala() {
    if (state.abortVoz) {
      state.abortVoz.abort();
      state.abortVoz = null;
    }
    try {
      state.audioPlayer.pause();
      state.audioPlayer.currentTime = 0;
    } catch {
      // ignora
    }
    if ('speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
  }

  function falarComNavegador(texto, aoFinalizar) {
    if (!('speechSynthesis' in window) || !texto) {
      aoFinalizar();
      return;
    }
    const utter = new SpeechSynthesisUtterance(texto);
    utter.lang = 'pt-BR';
    utter.rate = state.dados?.config?.velocidadeVoz || 1.05;
    utter.pitch = state.dados?.config?.tomVoz || 1.0;

    const voz = escolherVozPtBr();
    if (voz) utter.voice = voz;

    let terminou = false;
    const concluir = () => {
      if (terminou) return;
      terminou = true;
      aoFinalizar();
    };

    utter.onstart = () => definirEstadoVisual('speaking');
    utter.onend = concluir;
    utter.onerror = concluir;

    definirEstadoVisual('speaking');
    window.speechSynthesis.speak(utter);
  }

  async function falarTexto(texto, { aoTerminar = null, expressao = null } = {}) {
    if (expressao) definirExpressao(expressao);
    elAssistantSpeech.textContent = texto;
    state.ultimoTextoFalado = String(texto || '').trim();

    const aoFinalizar = () => {
      state.ultimaFalaFimMs = Date.now();
      definirEstadoVisual(state.escutaAmbiente ? 'ambient' : 'idle');
      if (aoTerminar) {
        aoTerminar();
      } else if (state.maosLivres && !state.escutaAmbiente) {
        setTimeout(() => iniciarEscutaConversa(), 600);
      } else {
        retomarEscutaAmbienteSeAtiva();
      }
    };

    if (!texto || state.mudo) {
      aoFinalizar();
      return;
    }

    pararFala();
    pausarEscutaAmbienteTemporariamente();

    const vozNatural = state.dados?.config?.vozNatural || 'pt-BR-FranciscaNeural';
    if (vozNatural === 'navegador') {
      falarComNavegador(texto, aoFinalizar);
      return;
    }

    const controller = new AbortController();
    state.abortVoz = controller;
    definirEstadoVisual('speaking', 'Gerando voz...');

    let usouFallbackNavegador = false;

    try {
      const headers = { 'Content-Type': 'application/json' };
      if (state.token) headers['X-Assistente-Token'] = state.token;

      const resp = await fetch('/api/voz', {
        method: 'POST',
        headers,
        signal: controller.signal,
        body: JSON.stringify({
          texto,
          voz: vozNatural,
          velocidade: state.dados?.config?.velocidadeVoz || 1.03,
        }),
      });

      if (!resp.ok) throw new Error(`HTTP ${resp.status} em /api/voz`);
      const blob = await resp.blob();
      if (!blob || blob.size < 256) throw new Error('Áudio neural vazio');
      if (controller.signal.aborted) return;

      const urlObj = URL.createObjectURL(blob);
      const audio = state.audioPlayer;
      definirEstadoVisual('speaking');

      await new Promise((resolve, reject) => {
        let fechado = false;
        const limpar = () => {
          if (fechado) return;
          fechado = true;
          URL.revokeObjectURL(urlObj);
          audio.onended = null;
          audio.onerror = null;
        };
        audio.onended = () => {
          limpar();
          resolve();
        };
        audio.onerror = () => {
          limpar();
          reject(new Error('Falha ao reproduzir áudio neural'));
        };
        audio.src = urlObj;
        audio.play().catch((err) => {
          limpar();
          reject(err || new Error('Autoplay bloqueado'));
        });
      });

      if (!controller.signal.aborted) {
        aoFinalizar();
      }
    } catch (erro) {
      if (erro?.name === 'AbortError') return;
      console.warn('Voz neural indisponível neste turno, usando fallback do aparelho:', erro?.message || erro);
      if (!state.avisoFallbackVozMostrado) {
        state.avisoFallbackVozMostrado = true;
        mostrarToast('Voz natural aguardando toque ou internet; usando voz reserva agora.', 'lembrete');
      }
      usouFallbackNavegador = true;
      falarComNavegador(texto, aoFinalizar);
    } finally {
      if (state.abortVoz === controller) {
        state.abortVoz = null;
      }
      if (usouFallbackNavegador) return;
    }
  }

  let audioDesbloqueado = false;
  function configurarDesbloqueioAudio() {
    const desbloquear = () => {
      if (audioDesbloqueado || state.falando) return;
      const audio = state.audioPlayer;
      if (!audio) return;
      try {
        // Silent WAV 1 sample para liberar reprodução automática após fetch assíncrono no Android
        audio.src = 'data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA';
        audio.volume = 0.01;
        const p = audio.play();
        if (p && typeof p.then === 'function') {
          p.then(() => {
            audio.pause();
            audio.volume = 1;
            audio.removeAttribute('src');
            audioDesbloqueado = true;
          }).catch(() => {
            audio.volume = 1;
          });
        }
      } catch {
        audio.volume = 1;
      }
    };
    window.addEventListener('pointerdown', desbloquear, { passive: true });
    window.addEventListener('keydown', desbloquear, { passive: true });
  }

  // ==================== RECONHECIMENTO DE VOZ (STT + ANTI-ECO) ====================

  const SpeechRecognitionAPI = window.SpeechRecognition || window.webkitSpeechRecognition || null;

  function normalizarPalavras(str = '') {
    return String(str)
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s]/gu, ' ')
      .split(/\s+/)
      .filter((w) => w.length >= 2);
  }

  function ehEcoDaAssistente(textoCaptado) {
    if (!state.ultimoTextoFalado) return false;
    // Se acabou de terminar de falar há menos de 1.5s ou ainda está falando, aplica filtro forte
    const palavrasFala = new Set(normalizarPalavras(state.ultimoTextoFalado));
    const palavrasCaptadas = normalizarPalavras(textoCaptado);
    if (!palavrasCaptadas.length || !palavrasFala.size) return false;

    let iguais = 0;
    for (const p of palavrasCaptadas) {
      if (palavrasFala.has(p)) iguais++;
    }
    const proporcao = iguais / palavrasCaptadas.length;
    return proporcao >= 0.6 && palavrasCaptadas.length >= 3;
  }

  function pararEscutaConversa() {
    if (state.recognition) {
      try {
        state.recognition.stop();
      } catch {
        // ignora
      }
      state.recognition = null;
    }
    if (state.gravandoFallback && state.mediaRecorder && state.mediaRecorder.state !== 'inactive') {
      state.mediaRecorder.stop();
    }
  }

  async function iniciarGravacaoAudioFallback() {
    if (!navigator.mediaDevices?.getUserMedia) {
      mostrarToast('Microfone indisponível neste navegador/HTTP. Use o teclado.', 'lembrete');
      definirEstadoVisual('idle');
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      state.audioChunks = [];
      let mime = '';
      if (typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported) {
        if (MediaRecorder.isTypeSupported('audio/webm;codecs=opus')) mime = 'audio/webm;codecs=opus';
        else if (MediaRecorder.isTypeSupported('audio/webm')) mime = 'audio/webm';
        else if (MediaRecorder.isTypeSupported('audio/mp4')) mime = 'audio/mp4';
      }
      const recorder = mime ? new MediaRecorder(stream, { mimeType: mime }) : new MediaRecorder(stream);
      mime = recorder.mimeType || mime || 'audio/webm';
      state.mediaRecorder = recorder;
      state.gravandoFallback = true;

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) state.audioChunks.push(ev.data);
      };

      recorder.onstop = async () => {
        state.gravandoFallback = false;
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(state.audioChunks, { type: mime });
        if (blob.size < 600) {
          definirEstadoVisual('idle');
          return;
        }
        const reader = new FileReader();
        reader.onloadend = () => {
          const base64 = String(reader.result || '').split(',')[1] || '';
          enviarInteracao({ audioBase64: base64, audioMime: mime });
        };
        reader.readAsDataURL(blob);
      };

      definirEstadoVisual('listening', 'Gravando sua voz... toque para enviar');
      recorder.start();
    } catch (erro) {
      mostrarToast(`Sem acesso ao microfone: ${erro.message}`, 'lembrete');
      definirEstadoVisual('idle');
    }
  }

  function iniciarEscutaConversa({ manterModoAmbiente = false } = {}) {
    desbloquearAudio();

    if (state.escutaAmbiente) {
      if (manterModoAmbiente) {
        pausarEscutaAmbienteTemporariamente();
      } else {
        alternarEscutaAmbiente(false);
      }
    }

    if (state.modoEstado === 'speaking') {
      pararFala();
      definirEstadoVisual('idle');
    }

    if (state.modoEstado === 'listening') {
      if (window.AuraNativa?.pararFalaNativa) {
        window.AuraNativa.pararFalaNativa();
        return;
      }
      pararEscutaConversa();
      return;
    }

    if (state.enviando) return;

    if (window.AuraNativa?.iniciarFalaNativa) {
      definirEstadoVisual('listening', 'Pode falar, estou ouvindo...');
      definirExpressao('focado');
      elUserTranscript.classList.remove('hidden');
      elUserTranscript.textContent = 'Ouvindo...';
      window.AuraNativa.iniciarFalaNativa();
      return;
    }

    if (!window.isSecureContext && location.hostname !== 'localhost' && location.hostname !== '127.0.0.1') {
      elBannerHttps.classList.remove('hidden');
      mostrarToast('Microfone exige HTTPS no Android. Abrindo teclado!', 'lembrete');
      elTextForm.classList.remove('hidden');
      elTextInput.focus();
      return;
    }

    if (!SpeechRecognitionAPI) {
      iniciarGravacaoAudioFallback();
      return;
    }

    const rec = new SpeechRecognitionAPI();
    rec.lang = 'pt-BR';
    rec.interimResults = true;
    rec.continuous = false;
    rec.maxAlternatives = 1;
    state.recognition = rec;

    let textoFinal = '';
    let enviou = false;

    rec.onstart = () => {
      definirEstadoVisual('listening', 'Pode falar, estou ouvindo...');
      definirExpressao('focado');
      elUserTranscript.classList.remove('hidden');
      elUserTranscript.textContent = 'Ouvindo...';
    };

    rec.onresult = (event) => {
      let parcial = '';
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const trecho = event.results[i][0].transcript;
        if (event.results[i].isFinal) {
          textoFinal += `${trecho} `;
        } else {
          parcial += trecho;
        }
      }
      const mostrar = (textoFinal + parcial).trim();
      if (mostrar) {
        elUserTranscript.classList.remove('hidden');
        elUserTranscript.textContent = `"${mostrar}"`;
      }
    };

    rec.onerror = (event) => {
      state.recognition = null;
      if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
        mostrarToast('Permita o microfone no Chrome do Android.', 'lembrete');
        definirEstadoVisual('idle');
        return;
      }
      if (event.error === 'network' || event.error === 'audio-capture') {
        iniciarGravacaoAudioFallback();
        return;
      }
      definirEstadoVisual('idle');
    };

    rec.onend = () => {
      state.recognition = null;
      const limpo = textoFinal.trim();
      if (limpo && !enviou) {
        if (ehEcoDaAssistente(limpo)) {
          definirEstadoVisual(state.escutaAmbiente ? 'ambient' : 'idle');
          definirExpressao('neutro');
          retomarEscutaAmbienteSeAtiva();
          return;
        }
        enviou = true;
        enviarInteracao({ texto: limpo });
      } else if (!enviou) {
        definirEstadoVisual(state.escutaAmbiente ? 'ambient' : 'idle');
        definirExpressao('neutro');
        retomarEscutaAmbienteSeAtiva();
      }
    };

    try {
      rec.start();
    } catch {
      iniciarGravacaoAudioFallback();
    }
  }

  // ==================== MODO OUVIR TUDO + DESPERTAR PELO NOME ====================

  function detectarChamadoPorNome(textoRaw = '') {
    const nome = (state.dados?.config?.nomeAssistente || 'Aura')
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .trim();
    const norm = String(textoRaw || '')
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/\s+/g, ' ')
      .trim();
    if (!norm || !nome) return { chamado: false, comando: '' };

    const escaped = nome.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const variantes = nome === 'aura' ? '(?:aura|(?:oi|ei|ola|fala|hey)\\s+(?:aura|laura|ora))' : `(?:(?:oi|ei|ola|fala|hey)\\s+)?${escaped}`;
    const re = new RegExp(`(?:^|\\b)${variantes}\\b[,:;!?\\s]*(.*)$`, 'i');
    const match = norm.match(re);
    if (!match) return { chamado: false, comando: '' };
    return { chamado: true, comando: (match[1] || '').trim() };
  }

  function alternarEscutaAmbiente(forcarEstado = null) {
    desbloquearAudio();
    const ligar = forcarEstado !== null ? forcarEstado : !state.escutaAmbiente;
    state.escutaAmbiente = ligar;
    btnAmbient.classList.toggle('active', ligar);

    if (!ligar) {
      pausarEscutaAmbienteTemporariamente();
      definirEstadoVisual('idle');
      return;
    }

    if (window.AuraNativa && !window.isSecureContext) {
      state.escutaAmbiente = false;
      btnAmbient.classList.remove('active');
      mostrarToast('Use o botão 🎙️ Falar no topo ou o microfone abaixo!', 'memoria');
      return;
    }

    if (!SpeechRecognitionAPI) {
      state.escutaAmbiente = false;
      btnAmbient.classList.remove('active');
      mostrarToast('Seu navegador não suporta escuta contínua.', 'lembrete');
      return;
    }

    const nome = state.dados?.config?.nomeAssistente || 'Aura';
    solicitarWakeLock(true);
    definirEstadoVisual('ambient', `Diga "${nome}" para chamar`);
    definirExpressao('focado');
    mostrarToast(`👂 Pode chamar "${nome}" a qualquer hora!`, 'memoria');
    iniciarCicloEscutaAmbiente();
  }

  function iniciarCicloEscutaAmbiente() {
    if (!state.escutaAmbiente || state.modoEstado === 'speaking') return;

    const rec = new SpeechRecognitionAPI();
    rec.lang = 'pt-BR';
    rec.interimResults = true;
    rec.continuous = true;
    state.ambientRecognition = rec;

    let buffer = '';
    let timerFlush = null;
    let despertou = false;

    const atenderChamadoPeloNome = async (comandoExtra) => {
      if (despertou) return;
      despertou = true;
      clearTimeout(timerFlush);
      buffer = '';
      pausarEscutaAmbienteTemporariamente();
      tocarSomDespertar();
      definirExpressao('feliz');

      if (comandoExtra && comandoExtra.length >= 4) {
        await enviarInteracao({ texto: comandoExtra });
      } else {
        await falarTexto('Oi! Pode falar, tô te ouvindo.', {
          expressao: 'feliz',
          aoTerminar: () => {
            // Abre escuta direta para ouvir o pedido e depois volta ao Ouvir Tudo
            state.maosLivres = false;
            btnHandsFree.classList.remove('active');
            iniciarEscutaConversa({ manterModoAmbiente: true });
          },
        });
      }
    };

    const descarregarBuffer = async () => {
      if (despertou) return;
      const trecho = buffer.trim();
      buffer = '';
      if (trecho.length < 10) return;
      if (state.modoEstado === 'speaking' || Date.now() - state.ultimaFalaFimMs < 1800) return;
      if (ehEcoDaAssistente(trecho)) return;

      const wake = detectarChamadoPorNome(trecho);
      if (wake.chamado) {
        atenderChamadoPeloNome(wake.comando || trecho);
        return;
      }

      try {
        const res = await api('/api/escuta', {
          method: 'POST',
          body: JSON.stringify({ texto: trecho, fonte: 'escuta_ambiente' }),
        });
        if (res?.estado) atualizarEstadoLocal(res.estado);
        if (res?.resultado?.relevante) {
          mostrarToast(`👂 Captado: ${res.resultado.resumoCurto}`, 'memoria');
          if (res.resultado.urgenteFalarAgora && res.resultado.falaSeUrgente) {
            falarTexto(res.resultado.falaSeUrgente, { expressao: 'alerta' });
          }
        }
      } catch {
        // segue escutando
      }
    };

    rec.onresult = (event) => {
      if (state.modoEstado === 'speaking' || despertou) return;
      let parcial = '';
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const txt = event.results[i][0].transcript;
        if (event.results[i].isFinal) {
          buffer += `${txt} `;
          const wakeFinal = detectarChamadoPorNome(buffer);
          if (wakeFinal.chamado && !ehEcoDaAssistente(buffer)) {
            atenderChamadoPeloNome(wakeFinal.comando || buffer.trim());
            return;
          }
        } else {
          parcial += `${txt} `;
        }
      }

      // Se só chamou pelo nome no interim ("Oi Aura"), já desperta rápido sem esperar 3.2s
      const wakeParcial = detectarChamadoPorNome(parcial);
      if (wakeParcial.chamado && !wakeParcial.comando && !ehEcoDaAssistente(parcial)) {
        atenderChamadoPeloNome('');
        return;
      }

      clearTimeout(timerFlush);
      timerFlush = setTimeout(descarregarBuffer, 2600);
    };

    rec.onend = () => {
      clearTimeout(timerFlush);
      state.ambientRecognition = null;
      if (!despertou && buffer.trim()) descarregarBuffer();
      if (!despertou && state.escutaAmbiente && state.modoEstado !== 'speaking') {
        setTimeout(() => iniciarCicloEscutaAmbiente(), 650);
      }
    };

    rec.onerror = (ev) => {
      state.ambientRecognition = null;
      state.errosEscutaAmbiente = (state.errosEscutaAmbiente || 0) + 1;
      if (ev?.error === 'not-allowed' || ev?.error === 'service-not-allowed' || state.errosEscutaAmbiente >= 4) {
        state.errosEscutaAmbiente = 0;
        alternarEscutaAmbiente(false);
        mostrarToast('Escuta contínua pausada para evitar bipes no aparelho.', 'lembrete');
        return;
      }
      if (!despertou && state.escutaAmbiente && state.modoEstado !== 'speaking') {
        setTimeout(() => iniciarCicloEscutaAmbiente(), 2500);
      }
    };

    try {
      rec.start();
    } catch {
      // ignora
    }
  }

  // ==================== CÂMERA AO VIVO ("VER") ====================

  async function alternarCamera(forcar = null) {
    const ligar = forcar !== null ? forcar : !state.cameraAtiva;
    if (!ligar) {
      if (state.cameraStream) {
        state.cameraStream.getTracks().forEach((t) => t.stop());
        state.cameraStream = null;
      }
      state.cameraAtiva = false;
      elCameraCard.classList.add('hidden');
      btnCamera.classList.remove('active');
      return;
    }

    if (!navigator.mediaDevices?.getUserMedia) {
      if (window.AuraNativa?.tirarFotoNativa) {
        window.AuraNativa.tirarFotoNativa();
        return;
      }
      mostrarToast('Câmera exige HTTPS no Chrome.', 'lembrete');
      if (!window.AuraNativa) elBannerHttps.classList.remove('hidden');
      return;
    }

    try {
      if (state.cameraStream) {
        state.cameraStream.getTracks().forEach((t) => t.stop());
      }
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: state.cameraFacing, width: { ideal: 960 } },
        audio: false,
      });
      state.cameraStream = stream;
      elCameraVideo.srcObject = stream;
      state.cameraAtiva = true;
      elCameraCard.classList.remove('hidden');
      btnCamera.classList.add('active');
    } catch (erro) {
      mostrarToast(`Erro ao abrir câmera: ${erro.message}`, 'lembrete');
    }
  }

  function capturarFrameCamera() {
    if (!state.cameraAtiva || !elCameraVideo.videoWidth) return '';
    const w = Math.min(768, elCameraVideo.videoWidth);
    const h = Math.round((elCameraVideo.videoHeight / elCameraVideo.videoWidth) * w);
    elCameraCanvas.width = w;
    elCameraCanvas.height = h;
    const ctx = elCameraCanvas.getContext('2d');
    ctx.drawImage(elCameraVideo, 0, 0, w, h);
    return elCameraCanvas.toDataURL('image/jpeg', 0.78);
  }

  // ==================== COMUNICAÇÃO COM O CÉREBRO ====================

  async function enviarInteracao({ texto = '', audioBase64 = '', audioMime = 'audio/webm', forcarFoto = false } = {}) {
    if (state.enviando) return;
    state.enviando = true;
    desbloquearAudio();

    const imagemBase64 = state.cameraAtiva || forcarFoto ? capturarFrameCamera() : '';
    if (texto) {
      elUserTranscript.classList.remove('hidden');
      elUserTranscript.textContent = `"${texto}"`;
    }

    definirEstadoVisual('thinking', imagemBase64 ? 'Olhando e pensando...' : 'Pensando...');
    definirExpressao('pensando');

    try {
      const data = await api('/api/conversar', {
        method: 'POST',
        body: JSON.stringify({
          texto,
          audioBase64,
          audioMime,
          imagemBase64,
          imagemMime: 'image/jpeg',
        }),
      });

      if (data.estado) atualizarEstadoLocal(data.estado);

      const resp = data.resposta;
      if (resp?.transcricaoUsuario && !texto) {
        elUserTranscript.classList.remove('hidden');
        elUserTranscript.textContent = `"${resp.transcricaoUsuario}"`;
      }

      const acoes = resp?.acoes || {};
      (acoes.lembretesCriados || []).forEach((l) => mostrarToast(`⏰ Lembrete: ${l.titulo}`, 'lembrete'));
      (acoes.lembretesEditados || []).forEach((l) => mostrarToast(`✏️ Atualizado: ${l.titulo}`, 'lembrete'));
      (acoes.lembretesConcluidos || []).forEach((l) => mostrarToast(`✅ Concluído: ${l.titulo}`, 'lembrete'));
      (acoes.memoriasSalvas || []).forEach((m) => mostrarToast(`🧠 Memorizei: ${m.fato}`, 'memoria'));
      (acoes.memoriasAtualizadas || []).forEach((m) => mostrarToast(`🔄 Memória corrigida: ${m.fato}`, 'memoria'));
      if (acoes.googleExecutado?.eventoAgenda?.titulo) {
        mostrarToast(`📅 Na Agenda: ${acoes.googleExecutado.eventoAgenda.titulo}`, 'memoria');
      }
      if (acoes.googleExecutado?.emailEnviado?.enviadoPara) {
        mostrarToast(`✉️ E-mail enviado para ${acoes.googleExecutado.emailEnviado.enviadoPara}`, 'memoria');
      }

      executarAcoesNoCelular(acoes.acoesCelular || []);
      falarTexto(resp?.fala || 'Pronto!', { expressao: resp?.expressao || 'feliz' });
    } catch (erro) {
      const msgErro = String(erro?.message || 'Erro ao responder.');
      const ehRede = /failed to fetch|networkerror|load failed|conectar/i.test(msgErro);
      definirEstadoVisual('idle', ehRede ? 'Erro de conexão' : 'IA ocupada no momento');
      definirExpressao('alerta');
      elAssistantSpeech.textContent = `Ops, não consegui responder agora: ${msgErro}`;
    } finally {
      state.enviando = false;
    }
  }

  async function pedirBriefingDia() {
    if (state.enviando) return;
    state.enviando = true;
    desbloquearAudio();
    definirEstadoVisual('thinking', 'Montando seu resumo...');
    definirExpressao('pensando');
    try {
      const data = await api('/api/briefing', { method: 'POST' });
      if (data.estado) atualizarEstadoLocal(data.estado);
      falarTexto(data.resposta?.fala || 'Tudo tranquilo por enquanto.', {
        expressao: data.resposta?.expressao || 'feliz',
      });
    } catch (erro) {
      definirEstadoVisual('idle');
      mostrarToast(`Erro no resumo: ${erro.message}`, 'lembrete');
    } finally {
      state.enviando = false;
    }
  }

  // ==================== ALARMES, NOTIFICAÇÕES SW & SSE ====================

  async function notificarSistemaAndroid(titulo, corpo) {
    if (!('Notification' in window) || Notification.permission !== 'granted') return;
    const opcoes = {
      body: corpo,
      icon: './icon.svg',
      badge: './icon.svg',
      vibrate: [250, 120, 250],
      tag: 'aura-lembrete',
      renotify: true,
    };

    try {
      if ('serviceWorker' in navigator) {
        const reg = await navigator.serviceWorker.getRegistration();
        if (reg && reg.showNotification) {
          await reg.showNotification(titulo, opcoes);
          return;
        }
      }
      new Notification(titulo, opcoes);
    } catch {
      // ignora se bloqueado
    }
  }

  function exibirAlarmeLembrete(lembrete, falaOpcional = '') {
    if (!lembrete?.id || state.alertasExibidos.has(lembrete.id)) return;
    state.alertasExibidos.add(lembrete.id);
    state.alertaAtualId = lembrete.id;

    elAlarmTitle.textContent = lembrete.titulo || 'Lembrete';
    elAlarmSub.textContent = lembrete.observacao || formatarDataBr(lembrete.dataHoraISO);
    elAlarmCard.classList.remove('hidden');

    if (navigator.vibrate) navigator.vibrate([300, 120, 300, 120, 300]);
    tocarSomAlarme();
    mostrarToast(`⏰ AGORA: ${lembrete.titulo}`, 'lembrete');
    const nomeAss = state.dados?.config?.nomeAssistente || 'Aura';
    notificarSistemaAndroid(`⏰ Lembrete (${nomeAss})`, lembrete.titulo || falaOpcional);

    const textoFala =
      falaOpcional ||
      `Ei, lembrete pra você: ${lembrete.titulo}.${lembrete.observacao ? ` ${lembrete.observacao}.` : ''}`;

    if (state.dados?.config?.falarLembretesAutomatico !== false) {
      falarTexto(textoFala, { expressao: 'alerta' });
    }
  }

  function esconderAlarmeCard() {
    elAlarmCard.classList.add('hidden');
    state.alertaAtualId = null;
  }

  function conectarEventosTempoReal() {
    if (state.eventSource) state.eventSource.close();
    const qs = state.token ? `?token=${encodeURIComponent(state.token)}` : '';
    const es = new EventSource(`/api/eventos${qs}`);
    state.eventSource = es;

    es.addEventListener('lembrete_disparado', (ev) => {
      try {
        const payload = JSON.parse(ev.data);
        if (payload?.lembrete) {
          exibirAlarmeLembrete(payload.lembrete, payload.fala || '');
        }
      } catch {
        // ignora
      }
    });

    es.addEventListener('escuta_capturada', (ev) => {
      try {
        const payload = JSON.parse(ev.data);
        if (payload.resumo) mostrarToast(`📌 ${payload.resumo}`, 'memoria');
        if (payload.urgenteFalarAgora && payload.falaSeUrgente) {
          falarTexto(payload.falaSeUrgente, { expressao: 'alerta' });
        }
      } catch {
        // ignora
      }
    });

    es.addEventListener('estado_atualizado', (ev) => {
      try {
        atualizarEstadoLocal(JSON.parse(ev.data));
      } catch {
        // ignora
      }
    });
  }

  function verificarLembretesLocaisAgora() {
    const lista = state.dados?.lembretes;
    if (!Array.isArray(lista)) return;
    const agoraMs = Date.now();
    for (const item of lista) {
      if (item.concluido || item.dispensadoEm || !item.dataHoraISO) continue;
      const alvoMs = new Date(item.dataHoraISO).getTime();
      if (!Number.isNaN(alvoMs) && alvoMs <= agoraMs && agoraMs - alvoMs < 30 * 60 * 1000) {
        exibirAlarmeLembrete(item);
      }
    }
  }

  // Checagem local de backup a cada 5s caso SSE atrase ou reconecte no 4G
  setInterval(verificarLembretesLocaisAgora, 5000);

  async function solicitarWakeLock(ligar) {
    if (window.AuraNativa?.definirTelaLigada) {
      try {
        window.AuraNativa.definirTelaLigada(Boolean(ligar));
        $('cfgWakeLock').checked = Boolean(ligar);
      } catch {
        // ignora
      }
    }
    if (!('wakeLock' in navigator)) return;
    try {
      if (ligar && !state.wakeLock) {
        state.wakeLock = await navigator.wakeLock.request('screen');
        state.wakeLock.addEventListener('release', () => {
          state.wakeLock = null;
          if (!window.AuraNativa?.definirTelaLigada) {
            $('cfgWakeLock').checked = false;
          }
        });
        $('cfgWakeLock').checked = true;
      } else if (!ligar && state.wakeLock) {
        await state.wakeLock.release();
        state.wakeLock = null;
        $('cfgWakeLock').checked = false;
      }
    } catch {
      // ignora
    }
  }

  // ==================== RENDERIZAÇÃO DO PAINEL ====================

  function formatarDataBr(iso) {
    if (!iso) return 'Sem horário definido';
    const dt = new Date(iso);
    if (Number.isNaN(dt.getTime())) return 'Sem horário';
    return dt.toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
  }

  function atualizarBotaoMudo() {
    elMudoIcon.textContent = state.mudo ? '🔇' : '🔊';
    btnMudo.classList.toggle('active', state.mudo);
  }

  function atualizarEstadoLocal(estado) {
    state.dados = {
      ...estado,
      googleStatus: estado?.googleStatus || state.dados?.googleStatus || null,
    };

    const nome = estado?.config?.nomeAssistente || 'Aura';
    elName.textContent = nome;
    document.title = `${nome} — Assistente Pessoal`;
    $('cfgNome').value = nome;
    if (window.AuraNativa?.definirNomeAssistente) {
      try {
        window.AuraNativa.definirNomeAssistente(nome);
      } catch {
        // ignora
      }
    }

    const tema = estado?.config?.corTema || 'azul';
    elApp.dataset.tema = tema;
    if ($('cfgCorTema')) $('cfgCorTema').value = tema;
    if ($('cfgPersonalidade')) $('cfgPersonalidade').value = estado?.config?.personalidade || 'amigavel';
    if ($('cfgModeloGemini')) $('cfgModeloGemini').value = estado?.config?.modeloGemini || 'gemini-3.5-flash-lite';
    if ($('cfgZapNumero')) $('cfgZapNumero').value = estado?.config?.whatsappNumeroDestino || '';
    if ($('cfgZapAuto')) $('cfgZapAuto').checked = estado?.config?.notificarWhatsAppAutomatico !== false;
    if ($('cfgCallMeBotKey') && estado?.config?.callmebotApiKeyConfigurada && !$('cfgCallMeBotKey').value) {
      $('cfgCallMeBotKey').placeholder = 'Chave já salva (digite outra para trocar)';
    }

    const vozNat = estado?.config?.vozNatural || 'pt-BR-FranciscaNeural';
    $('cfgVozNatural').value = vozNat;
    $('grupoVozCelular').classList.toggle('hidden', vozNat !== 'navegador');

    const vel = estado?.config?.velocidadeVoz || 1.05;
    $('cfgVelocidade').value = vel;
    $('lblVelocidade').textContent = `${vel}x`;

    const elStatusWa = $('statusWhatsApp');
    if (elStatusWa) {
      elStatusWa.textContent = estado.whatsappLeituraConectado
        ? 'Conectado ao seu bot (leitura de contatos e resumos).'
        : 'Não conectado (só conversa direta aqui).';
    }

    const pendentes = (estado.lembretes || []).filter((l) => !l.concluido);
    if (pendentes.length > 0) {
      elBadge.textContent = String(pendentes.length);
      elBadge.classList.remove('hidden');
    } else {
      elBadge.classList.add('hidden');
    }

    if (Array.isArray(estado.alertasPendentes) && estado.alertasPendentes.length > 0) {
      exibirAlarmeLembrete(estado.alertasPendentes[0]);
    } else {
      verificarLembretesLocaisAgora();
    }

    const gStatus = estado.googleStatus;
    const elGStatus = $('statusGoogle');
    const btnGCon = $('btnConectarGoogle');
    const btnGDesc = $('btnDesconectarGoogle');
    if (elGStatus && gStatus) {
      if (gStatus.conectado) {
        elGStatus.textContent = `Conectado${gStatus.email ? ` (${gStatus.email})` : ''} — Agenda, Gmail e Drive ativos.`;
        btnGCon?.classList.add('hidden');
        btnGDesc?.classList.remove('hidden');
      } else if (gStatus.credenciaisConfiguradas) {
        elGStatus.textContent = 'Pronto para conectar sua conta Google.';
        btnGCon?.classList.remove('hidden');
        btnGDesc?.classList.add('hidden');
      } else {
        elGStatus.textContent = 'Configure GOOGLE_CLIENT_ID e GOOGLE_CLIENT_SECRET no .env ou Render.';
        btnGCon?.classList.remove('hidden');
        btnGDesc?.classList.add('hidden');
      }
    }

    renderizarLembretes(estado.lembretes || []);
    renderizarPerfilAprendido(estado.perfilAprendido || {});
    renderizarMemorias(estado.memorias || []);
    renderizarDiario(
      estado.diario || [],
      estado.conversas || [],
      estado.sms || [],
      estado.notificacoesAndroid || [],
      estado.whatsappBotRecentes || []
    );
  }

  function renderizarLembretes(lista) {
    const container = $('listaLembretes');
    container.innerHTML = '';
    if (!lista.length) {
      const vazio = document.createElement('div');
      vazio.className = 'empty-state';
      vazio.textContent = 'Nenhum lembrete ainda. Fale "me lembra amanhã às 9h..." ou crie acima.';
      container.appendChild(vazio);
      return;
    }

    for (const item of lista) {
      const card = document.createElement('div');
      card.className = `item-card ${item.concluido ? 'done' : ''}`;

      const main = document.createElement('div');
      main.className = 'item-main';
      const title = document.createElement('div');
      title.className = 'item-title';
      title.textContent = item.titulo;
      const meta = document.createElement('div');
      meta.className = 'item-meta';
      const rec = item.recorrencia && item.recorrencia !== 'nenhuma' ? ` • ${item.recorrencia}` : '';
      meta.textContent = `⏰ ${formatarDataBr(item.dataHoraISO)}${rec}`;
      main.append(title, meta);

      const actions = document.createElement('div');
      actions.className = 'item-actions';

      if (!item.concluido) {
        const btnSnooze = document.createElement('button');
        btnSnooze.className = 'mini-action';
        btnSnooze.textContent = '+5m';
        btnSnooze.title = 'Adiar 5 minutos';
        btnSnooze.onclick = async () => {
          state.alertasExibidos.delete(item.id);
          const r = await api(`/api/lembretes/${encodeURIComponent(item.id)}`, {
            method: 'PATCH',
            body: JSON.stringify({ adiarMinutos: 5 }),
          });
          if (r.estado) atualizarEstadoLocal(r.estado);
          mostrarToast('⏰ Adiado por 5 minutos', 'lembrete');
        };
        actions.appendChild(btnSnooze);
      }

      const btnOk = document.createElement('button');
      btnOk.className = 'mini-action';
      btnOk.textContent = item.concluido ? '↩️' : '✓';
      btnOk.title = item.concluido ? 'Reabrir' : 'Concluir';
      btnOk.onclick = async () => {
        const r = await api(`/api/lembretes/${encodeURIComponent(item.id)}`, {
          method: 'PATCH',
          body: JSON.stringify({ concluido: !item.concluido }),
        });
        if (r.estado) atualizarEstadoLocal(r.estado);
      };

      const btnDel = document.createElement('button');
      btnDel.className = 'mini-action';
      btnDel.textContent = '🗑️';
      btnDel.title = 'Apagar';
      btnDel.onclick = async () => {
        const r = await api(`/api/lembretes/${encodeURIComponent(item.id)}`, { method: 'DELETE' });
        if (r.estado) atualizarEstadoLocal(r.estado);
      };

      actions.append(btnOk, btnDel);
      card.append(main, actions);
      container.appendChild(card);
    }
  }

  function renderizarMemorias(lista) {
    const container = $('listaMemorias');
    container.innerHTML = '';
    if (!lista.length) {
      const vazio = document.createElement('div');
      vazio.className = 'empty-state';
      vazio.textContent = 'Ainda não salvei memórias extras. Diga onde guardou algo ou conte sua rotina!';
      container.appendChild(vazio);
      return;
    }

    for (const item of lista) {
      const card = document.createElement('div');
      card.className = 'item-card';

      const main = document.createElement('div');
      main.className = 'item-main';
      const title = document.createElement('div');
      title.className = 'item-title';
      title.textContent = item.fato;
      const meta = document.createElement('div');
      meta.className = 'item-meta';
      meta.textContent = `🧠 ${item.categoria} • ${formatarDataBr(item.criadoEm)}`;
      main.append(title, meta);

      const btnDel = document.createElement('button');
      btnDel.className = 'mini-action';
      btnDel.textContent = '🗑️';
      btnDel.onclick = async () => {
        const r = await api(`/api/memorias/${encodeURIComponent(item.id)}`, { method: 'DELETE' });
        if (r.estado) atualizarEstadoLocal(r.estado);
      };

      card.append(main, btnDel);
      container.appendChild(card);
    }
  }

  const ROTULOS_PERFIL = {
    identidade: '👤 Identidade e vida',
    familiaEPessoas: '👨‍👩‍👧 Família e pessoas',
    rotinaEHorarios: '⏰ Rotina e horários',
    gostosEPreferencias: '💜 Gostos e preferências',
    objetivosEProjetos: '🎯 Objetivos e projetos',
  };

  function renderizarPerfilAprendido(perfil) {
    const container = $('listaPerfilAprendido');
    if (!container) return;
    container.innerHTML = '';

    const entries = Object.entries(ROTULOS_PERFIL)
      .map(([cat, rotulo]) => ({ cat, rotulo, itens: Array.isArray(perfil?.[cat]) ? perfil[cat] : [] }))
      .filter((x) => x.itens.length > 0);

    if (!entries.length) {
      container.innerHTML =
        '<div class="empty-state">Ainda estou aprendendo sobre você. Converse naturalmente sobre sua rotina, trabalho, gostos e família que eu vou guardar aqui!</div>';
      return;
    }

    for (const { cat, rotulo, itens } of entries) {
      for (let idx = 0; idx < itens.length; idx++) {
        const fato = itens[idx];
        const card = document.createElement('div');
        card.className = 'item-card';

        const main = document.createElement('div');
        main.className = 'item-main';
        const txt = document.createElement('div');
        txt.className = 'item-title';
        txt.textContent = fato;
        const badge = document.createElement('div');
        badge.className = 'item-meta';
        badge.textContent = rotulo;
        main.append(txt, badge);

        const btnDel = document.createElement('button');
        btnDel.className = 'mini-action';
        btnDel.textContent = '🗑️';
        btnDel.title = 'Remover aprendizado';
        btnDel.onclick = async () => {
          const resp = await api(`/api/perfil/${encodeURIComponent(cat)}/${idx}`, { method: 'DELETE' });
          atualizarEstadoLocal(resp.estado);
        };

        card.append(main, btnDel);
        container.appendChild(card);
      }
    }
  }

  function renderizarDiario(diario, conversas, sms = [], notifs = [], waBot = []) {
    const cWaBot = $('listaWhatsappBot');
    if (cWaBot) {
      cWaBot.innerHTML = '';
      if (!waBot.length) {
        const vazio = document.createElement('div');
        vazio.className = 'empty-state';
        vazio.textContent = 'Nenhuma conversa recente lida do bot Meu agente.';
        cWaBot.appendChild(vazio);
      } else {
        for (const linha of waBot.slice(0, 8)) {
          const card = document.createElement('div');
          card.className = 'item-card';
          const main = document.createElement('div');
          main.className = 'item-main';
          const title = document.createElement('div');
          title.className = 'item-title';
          title.textContent = String(linha).replace(/^- /, '');
          main.appendChild(title);
          card.appendChild(main);
          cWaBot.appendChild(card);
        }
      }
    }

    const cMsgs = $('listaMensagensCelular');
    if (cMsgs) {
      cMsgs.innerHTML = '';
      const combinado = [
        ...sms.map((s) => ({
          titulo: `SMS de ${s.remetente}: ${s.texto}`,
          meta: `📩 SMS • ${formatarDataBr(s.criadoEm)}`,
          ts: new Date(s.criadoEm).getTime(),
        })),
        ...notifs.map((n) => ({
          titulo: `${n.app}${n.titulo ? ` (${n.titulo})` : ''}: ${n.texto}`,
          meta: `💬 Notificação • ${formatarDataBr(n.criadoEm)}`,
          ts: new Date(n.criadoEm).getTime(),
        })),
      ].sort((a, b) => b.ts - a.ts);

      if (!combinado.length) {
        const vazio = document.createElement('div');
        vazio.className = 'empty-state';
        vazio.textContent = 'Nenhum SMS ou notificação encaminhada do Android ainda.';
        cMsgs.appendChild(vazio);
      } else {
        for (const item of combinado.slice(0, 20)) {
          const card = document.createElement('div');
          card.className = 'item-card';
          const main = document.createElement('div');
          main.className = 'item-main';
          const title = document.createElement('div');
          title.className = 'item-title';
          title.textContent = item.titulo;
          const meta = document.createElement('div');
          meta.className = 'item-meta';
          meta.textContent = item.meta;
          main.append(title, meta);
          card.appendChild(main);
          cMsgs.appendChild(card);
        }
      }
    }

    const cDiario = $('listaDiario');
    cDiario.innerHTML = '';
    if (!diario.length) {
      const vazio = document.createElement('div');
      vazio.className = 'empty-state';
      vazio.textContent = 'Nenhuma captura ambiente ou notificação recebida ainda.';
      cDiario.appendChild(vazio);
    } else {
      for (const d of diario) {
        const card = document.createElement('div');
        card.className = 'item-card';
        const main = document.createElement('div');
        main.className = 'item-main';
        const title = document.createElement('div');
        title.className = 'item-title';
        title.textContent = d.resumo;
        const meta = document.createElement('div');
        meta.className = 'item-meta';
        meta.textContent = `📡 ${d.fonte} • ${formatarDataBr(d.criadoEm)}`;
        main.append(title, meta);
        card.appendChild(main);
        cDiario.appendChild(card);
      }
    }

    const cConv = $('listaConversas');
    cConv.innerHTML = '';
    if (!conversas.length) {
      const vazio = document.createElement('div');
      vazio.className = 'empty-state';
      vazio.textContent = 'Suas conversas com o assistente aparecerão aqui.';
      cConv.appendChild(vazio);
    } else {
      for (const m of [...conversas].reverse()) {
        const card = document.createElement('div');
        card.className = 'item-card';
        const main = document.createElement('div');
        main.className = 'item-main';
        const title = document.createElement('div');
        title.className = 'item-title';
        title.textContent = `${m.papel === 'usuario' ? 'Você' : state.dados?.config?.nomeAssistente || 'Aura'}: ${m.texto}`;
        const meta = document.createElement('div');
        meta.className = 'item-meta';
        meta.textContent = formatarDataBr(m.criadoEm);
        main.append(title, meta);
        card.appendChild(main);
        cConv.appendChild(card);
      }
    }
  }

  // ==================== EVENTOS DA INTERFACE ====================

  function abrirDrawer(abrir) {
    elDrawer.classList.toggle('hidden', !abrir);
    elDrawerBackdrop.classList.toggle('hidden', !abrir);
  }

  elFaceContainer.addEventListener('click', () => iniciarEscutaConversa());
  btnTalk.addEventListener('click', () => iniciarEscutaConversa());
  btnCamera.addEventListener('click', () => alternarCamera());
  btnBriefing.addEventListener('click', () => pedirBriefingDia());
  btnDrawer.addEventListener('click', () => abrirDrawer(true));
  btnCloseDrawer.addEventListener('click', () => abrirDrawer(false));
  elDrawerBackdrop.addEventListener('click', () => abrirDrawer(false));

  btnMudo.addEventListener('click', () => {
    state.mudo = !state.mudo;
    localStorage.setItem('assistente_mudo', String(state.mudo));
    if (state.mudo) pararFala();
    atualizarBotaoMudo();
    mostrarToast(state.mudo ? '🔇 Voz silenciada' : '🔊 Voz ativada', 'lembrete');
  });

  $('btnAlarmDone').addEventListener('click', async () => {
    const id = state.alertaAtualId;
    esconderAlarmeCard();
    if (!id) return;
    const r = await api(`/api/lembretes/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify({ concluido: true, dispensar: true }),
    });
    if (r.estado) atualizarEstadoLocal(r.estado);
  });

  $('btnAlarmSnooze').addEventListener('click', async () => {
    const id = state.alertaAtualId;
    esconderAlarmeCard();
    if (!id) return;
    state.alertasExibidos.delete(id);
    const r = await api(`/api/lembretes/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify({ adiarMinutos: 5 }),
    });
    if (r.estado) atualizarEstadoLocal(r.estado);
    mostrarToast('⏰ Adiado para daqui a 5 minutos', 'lembrete');
  });

  $('btnAlarmDismiss').addEventListener('click', async () => {
    const id = state.alertaAtualId;
    esconderAlarmeCard();
    if (!id) return;
    const r = await api(`/api/lembretes/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify({ dispensar: true }),
    });
    if (r.estado) atualizarEstadoLocal(r.estado);
  });

  btnHandsFree.addEventListener('click', () => {
    desbloquearAudio();
    state.maosLivres = !state.maosLivres;
    btnHandsFree.classList.toggle('active', state.maosLivres);
    if (state.maosLivres) {
      solicitarWakeLock(true);
      mostrarToast('🔁 Bate-papo contínuo ligado!', 'lembrete');
    } else {
      mostrarToast('Bate-papo contínuo desligado.', 'lembrete');
    }
  });

  btnAmbient.addEventListener('click', () => alternarEscutaAmbiente());

  btnKeyboard.addEventListener('click', () => {
    const escondido = elTextForm.classList.toggle('hidden');
    btnKeyboard.classList.toggle('active', !escondido);
    if (!escondido) elTextInput.focus();
  });

  elTextForm.addEventListener('submit', (ev) => {
    ev.preventDefault();
    const txt = elTextInput.value.trim();
    if (!txt) return;
    elTextInput.value = '';
    enviarInteracao({ texto: txt });
  });

  $('btnTrocarCamera').addEventListener('click', () => {
    state.cameraFacing = state.cameraFacing === 'environment' ? 'user' : 'environment';
    alternarCamera(true);
  });

  $('btnCapturarAgora').addEventListener('click', () => {
    enviarInteracao({
      texto: 'Olha o que estou mostrando na câmera agora e me diz o que você vê ou se preciso lembrar de algo disso.',
      forcarFoto: true,
    });
  });

  $('btnFecharCamera').addEventListener('click', () => alternarCamera(false));
  $('btnFecharBanner').addEventListener('click', () => elBannerHttps.classList.add('hidden'));

  document.querySelectorAll('.tab').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.tab').forEach((b) => b.classList.remove('active'));
      document.querySelectorAll('.tab-panel').forEach((p) => p.classList.remove('active'));
      btn.classList.add('active');
      $(`tab-${btn.dataset.tab}`).classList.add('active');
    });
  });

  $('formNovoLembrete').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const titulo = $('inputLembreteTitulo').value.trim();
    const dataRaw = $('inputLembreteData').value;
    const recorrencia = $('inputLembreteRec').value;
    if (!titulo) return;
    const dataHoraISO = dataRaw ? new Date(dataRaw).toISOString() : null;
    const r = await api('/api/lembretes', {
      method: 'POST',
      body: JSON.stringify({ titulo, dataHoraISO, recorrencia }),
    });
    if (r.estado) atualizarEstadoLocal(r.estado);
    $('inputLembreteTitulo').value = '';
    $('inputLembreteData').value = '';
  });

  $('formNovaMemoria').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const fato = $('inputMemoriaFato').value.trim();
    const categoria = $('inputMemoriaCat').value;
    if (!fato) return;
    try {
      const r = await api('/api/memorias', {
        method: 'POST',
        body: JSON.stringify({ fato, categoria }),
      });
      if (r.estado) atualizarEstadoLocal(r.estado);
      $('inputMemoriaFato').value = '';
    } catch (erro) {
      mostrarToast(erro.message, 'lembrete');
    }
  });

  $('btnLimparConversa').addEventListener('click', async () => {
    const r = await api('/api/conversas', { method: 'DELETE' });
    if (r.estado) atualizarEstadoLocal(r.estado);
  });

  $('btnSalvarNome').addEventListener('click', async () => {
    const nome = $('cfgNome').value.trim();
    if (!nome) return;
    await api('/api/config', { method: 'PATCH', body: JSON.stringify({ nomeAssistente: nome }) });
    if (window.AuraNativa?.definirNomeAssistente) {
      try {
        window.AuraNativa.definirNomeAssistente(nome);
      } catch {
        // ignora
      }
    }
    mostrarToast(`Nome alterado para ${nome}! Agora você pode chamar por "${nome}".`, 'memoria');
  });

  $('cfgPersonalidade')?.addEventListener('change', async (ev) => {
    await api('/api/config', { method: 'PATCH', body: JSON.stringify({ personalidade: ev.target.value }) });
    mostrarToast('Personalidade atualizada!', 'memoria');
  });

  $('cfgCorTema')?.addEventListener('change', async (ev) => {
    const corTema = ev.target.value;
    elApp.dataset.tema = corTema;
    await api('/api/config', { method: 'PATCH', body: JSON.stringify({ corTema }) });
  });

  $('cfgModeloGemini')?.addEventListener('change', async (ev) => {
    const modeloGemini = ev.target.value;
    await api('/api/config', { method: 'PATCH', body: JSON.stringify({ modeloGemini }) });
    mostrarToast(
      modeloGemini === 'gemini-3.5-flash'
        ? '🧠 Gemini Inteligência Máxima ativado!'
        : '⚡ Modelo atualizado!',
      'memoria'
    );
  });

  $('btnSalvarZap')?.addEventListener('click', async () => {
    const whatsappNumeroDestino = ($('cfgZapNumero')?.value || '').replace(/\D/g, '');
    const callmebotApiKey = ($('cfgCallMeBotKey')?.value || '').trim();
    const payload = { whatsappNumeroDestino };
    if (callmebotApiKey) payload.callmebotApiKey = callmebotApiKey;
    await api('/api/config', { method: 'PATCH', body: JSON.stringify(payload) });
    if ($('cfgZapNumero')) $('cfgZapNumero').value = whatsappNumeroDestino;
    mostrarToast('💬 Configuração do WhatsApp salva!', 'memoria');
  });

  $('cfgZapAuto')?.addEventListener('change', async (ev) => {
    await api('/api/config', {
      method: 'PATCH',
      body: JSON.stringify({ notificarWhatsAppAutomatico: Boolean(ev.target.checked) }),
    });
  });

  $('btnTestarZapNotif')?.addEventListener('click', async () => {
    try {
      const whatsappNumeroDestino = ($('cfgZapNumero')?.value || '').replace(/\D/g, '');
      const callmebotApiKey = ($('cfgCallMeBotKey')?.value || '').trim();
      const payload = { whatsappNumeroDestino };
      if (callmebotApiKey) payload.callmebotApiKey = callmebotApiKey;
      await api('/api/config', { method: 'PATCH', body: JSON.stringify(payload) });

      const r = await api('/api/whatsapp/testar', { method: 'POST' });
      if (r.viaBot || r.viaCallMeBot) {
        const canais = [r.viaBot ? 'Bot WhatsApp' : '', r.viaCallMeBot ? 'CallMeBot' : ''].filter(Boolean).join(' + ');
        mostrarToast(`💬 Mensagem enviada para a fila (${canais})! Confira seu WhatsApp.`, 'memoria');
      } else {
        mostrarToast('Bot Meu agente não detectado e sem CallMeBot configurado.', 'lembrete');
      }
    } catch (erro) {
      mostrarToast(`Erro ao testar WhatsApp: ${erro.message}`, 'lembrete');
    }
  });

  $('cfgVozNatural').addEventListener('change', async (ev) => {
    const valor = ev.target.value;
    $('grupoVozCelular').classList.toggle('hidden', valor !== 'navegador');
    await api('/api/config', { method: 'PATCH', body: JSON.stringify({ vozNatural: valor }) });
  });

  $('cfgVoz').addEventListener('change', async (ev) => {
    await api('/api/config', { method: 'PATCH', body: JSON.stringify({ vozPreferida: ev.target.value }) });
  });

  $('cfgVelocidade').addEventListener('input', (ev) => {
    $('lblVelocidade').textContent = `${ev.target.value}x`;
  });

  $('cfgVelocidade').addEventListener('change', async (ev) => {
    await api('/api/config', {
      method: 'PATCH',
      body: JSON.stringify({ velocidadeVoz: Number(ev.target.value) }),
    });
  });

  $('btnTestarVoz').addEventListener('click', () => {
    desbloquearAudio();
    const nome = state.dados?.config?.nomeAssistente || 'Aura';
    falarTexto(`Oi Moisés! Eu sou a ${nome}. Agora eu tô usando uma voz natural bem mais gostosa de conversar!`, {
      expressao: 'feliz',
    });
  });

  $('cfgWakeLock').addEventListener('change', (ev) => solicitarWakeLock(ev.target.checked));

  function urlBase64ParaUint8Array(base64String) {
    const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
    const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
    const rawData = window.atob(base64);
    const outputArray = new Uint8Array(rawData.length);
    for (let i = 0; i < rawData.length; ++i) {
      outputArray[i] = rawData.charCodeAt(i);
    }
    return outputArray;
  }

  async function inscreverWebPush({ silencioso = false } = {}) {
    const elPushStatus = $('statusPush');
    if (!window.isSecureContext && location.hostname !== 'localhost' && location.hostname !== '127.0.0.1') {
      if (elPushStatus) elPushStatus.textContent = 'Requer HTTPS (abra pelo iniciar-assistente-android.bat).';
      if (!silencioso) mostrarToast('Push exige HTTPS no Android.', 'lembrete');
      return false;
    }

    if (!('serviceWorker' in navigator) || !('PushManager' in window)) {
      if (elPushStatus) elPushStatus.textContent = 'Navegador sem suporte a Push (use Google Chrome).';
      if (!silencioso) mostrarToast('Use o Google Chrome para Push.', 'lembrete');
      return false;
    }

    try {
      const reg = await Promise.race([
        navigator.serviceWorker.ready,
        new Promise((_, rej) => setTimeout(() => rej(new Error('Service Worker demorou para iniciar')), 5000)),
      ]);
      if (reg.active && state.token) {
        reg.active.postMessage({ type: 'SET_TOKEN', token: state.token });
      }

      const { publicKey } = await api('/api/push/chave');
      if (!publicKey) return false;

      const chaveAnterior = localStorage.getItem('aura_vapid_pub') || '';
      let sub = await reg.pushManager.getSubscription();
      if (sub && chaveAnterior && chaveAnterior !== publicKey) {
        await sub.unsubscribe().catch(() => {});
        sub = null;
      }

      if (!sub) {
        sub = await reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ParaUint8Array(publicKey),
        });
      }

      localStorage.setItem('aura_vapid_pub', publicKey);
      await api('/api/push/inscrever', {
        method: 'POST',
        body: JSON.stringify({ subscription: sub.toJSON() }),
      });

      if (elPushStatus) elPushStatus.textContent = 'Ativo! Acorda o celular mesmo em segundo plano.';
      return true;
    } catch (erro) {
      if (elPushStatus) elPushStatus.textContent = `Falha ao ativar Push: ${erro.message}`;
      if (!silencioso) mostrarToast(`Erro no Push: ${erro.message}`, 'lembrete');
      return false;
    }
  }

  $('btnPermNotif').addEventListener('click', async () => {
    if (window.AuraNativa?.testarPermissoesAutomatico) {
      window.AuraNativa.testarPermissoesAutomatico();
      return;
    }
    if (window.AuraNativa?.abrirPermissoes) {
      window.AuraNativa.abrirPermissoes();
      return;
    }
    if (!('Notification' in window)) {
      mostrarToast('Notificações não suportadas aqui.', 'lembrete');
      return;
    }
    const perm = await Notification.requestPermission();
    if (perm !== 'granted') {
      mostrarToast('Permissão de notificação negada no Chrome.', 'lembrete');
      return;
    }
    const okPush = await inscreverWebPush({ silencioso: false });
    mostrarToast(okPush ? 'Alertas em segundo plano ativados!' : 'Notificações locais ativadas!', 'lembrete');
  });

  $('btnTestarPush').addEventListener('click', async () => {
    if (window.AuraNativa?.testarAlertaNativo) {
      window.AuraNativa.testarAlertaNativo();
      exibirAlarmeLembrete(
        { id: 'teste_nativo', titulo: 'Teste de Alarme e Notificação', observacao: 'Alertas funcionando no Android!' },
        'Teste de alerta funcionando perfeitamente!'
      );
      mostrarToast('🔔 Notificação e alarme nativo disparados!', 'memoria');
      return;
    }
    try {
      let r = await api('/api/push/testar', { method: 'POST' });
      if (r.inscritos === 0 && 'Notification' in window && Notification.permission === 'granted') {
        const ok = await inscreverWebPush({ silencioso: true });
        if (ok) r = await api('/api/push/testar', { method: 'POST' });
      }
      if (r.enviados > 0) {
        mostrarToast(`Push enviado para ${r.enviados} aparelho(s)!`, 'lembrete');
      } else if (r.erros?.length) {
        mostrarToast(`Erro Push (${r.erros[0].status}): ${r.erros[0].detalhe}`, 'lembrete');
      } else {
        mostrarToast('Toque em Ativar primeiro no Chrome (HTTPS).', 'lembrete');
      }
    } catch (erro) {
      mostrarToast(`Erro: ${erro.message}`, 'lembrete');
    }
  });

  async function copiarTexto(texto, label) {
    try {
      await navigator.clipboard.writeText(texto);
      mostrarToast(`${label} copiado!`, 'memoria');
    } catch {
      mostrarToast('Selecione e copie o link manualmente.', 'lembrete');
    }
  }

  $('btnCopiarZap')?.addEventListener('click', () => copiarTexto($('webhookUrl').textContent, 'Link WhatsApp'));
  $('btnCopiarSms')?.addEventListener('click', () => copiarTexto($('webhookSmsUrl').textContent, 'Link SMS'));

  function executarAcoesNoCelular(lista = []) {
    if (!Array.isArray(lista) || !lista.length) return;
    const nativa = window.AuraNativa || null;

    for (const acao of lista) {
      const tipo = acao?.tipo;
      const alvo = String(acao?.alvo || '').trim();
      const msg = String(acao?.mensagem || '').trim();
      if (!tipo || !alvo) continue;

      if (tipo === 'abrir_app') {
        if (nativa?.abrirApp) {
          const ok = nativa.abrirApp(alvo);
          mostrarToast(ok ? `📱 Abrindo ${alvo}` : `Não achei o app ${alvo}`, 'memoria');
        } else {
          mostrarToast(`📱 Para abrir "${alvo}", use no app .apk nativo.`, 'lembrete');
        }
      } else if (tipo === 'abrir_whatsapp') {
        if (nativa?.abrirWhatsApp) {
          nativa.abrirWhatsApp(alvo, msg);
        } else {
          const num = alvo.replace(/\D/g, '');
          const url = num
            ? `https://wa.me/${num}${msg ? `?text=${encodeURIComponent(msg)}` : ''}`
            : `https://wa.me/?text=${encodeURIComponent(msg || alvo)}`;
          window.open(url, '_blank');
        }
      } else if (tipo === 'ligar') {
        if (nativa?.ligar) {
          nativa.ligar(alvo);
        } else {
          window.location.href = `tel:${alvo.replace(/[^\d+]/g, '')}`;
        }
      } else if (tipo === 'atender_ligacao') {
        if (nativa?.atenderLigacao) {
          const ok = nativa.atenderLigacao();
          mostrarToast(ok ? '📞 Atendendo ligação!' : 'Nenhuma chamada tocando ou falta permissão/acessibilidade.', ok ? 'memoria' : 'lembrete');
        } else {
          mostrarToast('📞 Atender ligação disponível no app .apk nativo.', 'lembrete');
        }
      } else if (tipo === 'desligar_ligacao') {
        if (nativa?.desligarLigacao) {
          nativa.desligarLigacao();
        } else {
          mostrarToast('📵 Desligar ligação disponível no app .apk nativo.', 'lembrete');
        }
      } else if (tipo === 'pesquisar_google') {
        if (nativa?.pesquisarGoogle) {
          nativa.pesquisarGoogle(alvo);
        } else {
          window.open(`https://www.google.com/search?q=${encodeURIComponent(alvo)}`, '_blank');
        }
      } else if (tipo === 'tocar_youtube') {
        if (nativa?.tocarYouTube) {
          nativa.tocarYouTube(alvo);
        } else {
          window.open(`https://www.youtube.com/results?search_query=${encodeURIComponent(alvo)}`, '_blank');
        }
      } else if (tipo === 'navegar_maps') {
        if (nativa?.navegarMaps) {
          nativa.navegarMaps(alvo);
        } else {
          window.open(`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(alvo)}`, '_blank');
        }
      } else if (tipo === 'definir_alarme') {
        if (nativa?.definirAlarme && typeof acao.hora === 'number' && typeof acao.minuto === 'number') {
          nativa.definirAlarme(acao.hora, acao.minuto, msg || alvo);
        }
      } else if (tipo === 'definir_timer') {
        const seg = Number(acao.segundos) || 60;
        if (nativa?.definirTimer) {
          nativa.definirTimer(seg, msg || alvo);
        } else {
          mostrarToast(`⏱️ Timer de ${seg}s pedido (use no app .apk nativo).`, 'lembrete');
        }
      } else if (tipo === 'enviar_sms') {
        if (nativa?.enviarSms) {
          nativa.enviarSms(alvo, msg);
        } else {
          window.location.href = `sms:${alvo.replace(/[^\d+]/g, '')}?body=${encodeURIComponent(msg)}`;
        }
      } else if (tipo === 'lanterna') {
        const ligar = /lig|ativ|on|abre|acend/i.test(alvo);
        if (nativa?.controlarLanterna) {
          nativa.controlarLanterna(ligar);
          mostrarToast(ligar ? '🔦 Lanterna ligada' : '🔦 Lanterna desligada', 'memoria');
        } else {
          mostrarToast('🔦 Lanterna só funciona no app .apk nativo.', 'lembrete');
        }
      } else if (tipo === 'controle_sistema') {
        if (alvo === 'clicar_texto' && nativa?.clicarTextoNaTela) {
          const ok = nativa.clicarTextoNaTela(msg);
          if (!ok) mostrarToast('Ative Acessibilidade em 🔔 Permissões para clicar na tela.', 'lembrete');
        } else if (alvo === 'ler_tela' && nativa?.lerTextoTela) {
          const conteudoTela = nativa.lerTextoTela();
          if (conteudoTela) {
            enviarInteracao({ texto: `Estou vendo isso na tela do celular agora:\n${conteudoTela}\nResponda ou ajude com base nisso.` });
          } else {
            mostrarToast('Ative Acessibilidade em 🔔 Permissões para ler a tela.', 'lembrete');
          }
        } else if (nativa?.acaoSistema) {
          const ok = nativa.acaoSistema(alvo);
          if (!ok) mostrarToast('Ative Acessibilidade em 🔔 Permissões no topo do app.', 'lembrete');
        } else {
          mostrarToast('Controle do sistema disponível no app .apk nativo.', 'lembrete');
        }
      }
    }
  }

  // Ponte para o app Android nativo entregar comandos captados pelo Wake Word em segundo plano
  window.auraReceberComandoVoz = (texto) => {
    const limpo = String(texto || '').trim();
    desbloquearAudio();
    if (!limpo) {
      iniciarEscutaConversa();
      return;
    }
    enviarInteracao({ texto: limpo });
  };

  window.auraEstadoEscutaNativa = (ativo, textoParcial = '') => {
    if (ativo) {
      definirEstadoVisual('listening', 'Pode falar, estou ouvindo...');
      definirExpressao('focado');
      elUserTranscript.classList.remove('hidden');
      elUserTranscript.textContent = textoParcial ? `"${textoParcial}"` : 'Ouvindo...';
    } else {
      definirEstadoVisual(state.escutaAmbiente ? 'ambient' : 'idle');
      definirExpressao('neutro');
      if (textoParcial) mostrarToast(textoParcial, 'lembrete');
    }
  };

  window.auraReceberFotoNativa = (dataUrl) => {
    if (!dataUrl) return;
    desbloquearAudio();
    enviarInteracao({
      texto: 'Olha essa foto que tirei com a câmera do celular e me diga o que vê ou como pode ajudar.',
      imagemBase64: dataUrl,
      imagemMime: 'image/jpeg',
    });
  };

  $('btnConectarGoogle')?.addEventListener('click', async () => {
    if (state.dados?.googleStatus && !state.dados.googleStatus.credenciaisConfiguradas) {
      mostrarToast('Configure GOOGLE_CLIENT_ID e GOOGLE_CLIENT_SECRET no .env ou Render.', 'lembrete');
      return;
    }
    try {
      const r = await api('/api/google/auth');
      if (r.url) {
        window.location.href = r.url;
      }
    } catch (erro) {
      mostrarToast(erro.message, 'lembrete');
    }
  });

  $('btnDesconectarGoogle')?.addEventListener('click', async () => {
    try {
      const r = await api('/api/google/desconectar', { method: 'POST' });
      if (state.dados) {
        state.dados.googleStatus = r.googleStatus;
        atualizarEstadoLocal(state.dados);
      }
      mostrarToast('Conta Google desconectada.', 'lembrete');
    } catch (erro) {
      mostrarToast(erro.message, 'lembrete');
    }
  });

  $('btnSimularMsg')?.addEventListener('click', async () => {
    try {
      await api('/api/sms-android', {
        method: 'POST',
        body: JSON.stringify({
          remetente: 'Teste Celular',
          texto: 'Entrega do pedido confirmada para hoje às 18h.',
        }),
      });
      await api('/api/notificacao-android', {
        method: 'POST',
        body: JSON.stringify({
          app: 'WhatsApp',
          titulo: 'Teste Zap',
          texto: 'Lembrar de comprar café hoje.',
        }),
      });
      const estado = await api('/api/estado');
      atualizarEstadoLocal(estado);
      mostrarToast('📩 SMS e Notificação de teste salvos no Diário!', 'memoria');
    } catch (erro) {
      mostrarToast(`Erro no teste: ${erro.message}`, 'lembrete');
    }
  });

  $('btnExportarBackup')?.addEventListener('click', async () => {
    try {
      const dados = await api('/api/backup');
      const blob = new Blob([JSON.stringify(dados, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `aura-backup-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      mostrarToast('☁️ Backup exportado!', 'memoria');
    } catch (erro) {
      mostrarToast(`Erro ao exportar backup: ${erro.message}`, 'lembrete');
    }
  });

  $('btnRestaurarBackup')?.addEventListener('click', () => {
    $('inputBackupFile')?.click();
  });

  $('inputBackupFile')?.addEventListener('change', async (ev) => {
    const file = ev.target?.files?.[0];
    if (!file) return;
    try {
      const texto = await file.text();
      const json = JSON.parse(texto);
      const resp = await api('/api/backup', {
        method: 'POST',
        body: JSON.stringify(json),
      });
      if (resp?.estado) atualizarEstadoLocal(resp.estado);
      mostrarToast('☁️ Backup restaurado com sucesso!', 'memoria');
    } catch (erro) {
      mostrarToast(`Arquivo de backup inválido: ${erro.message}`, 'lembrete');
    } finally {
      ev.target.value = '';
    }
  });

  // ==================== INICIALIZAÇÃO ====================

  async function inicializar() {
    window.addEventListener('error', (ev) => {
      if (elAssistantSpeech && ev?.message) {
        elAssistantSpeech.textContent = `Erro na interface: ${ev.message}`;
      }
    });

    if (window.location.protocol === 'file:') {
      definirEstadoVisual('idle', 'Abra pelo link do servidor');
      elAssistantSpeech.textContent =
        'Não abra este arquivo direto. Dê duplo clique em iniciar-assistente-android.bat e acesse o link ou QR Code no navegador.';
      return;
    }

    atualizarBotaoMudo();
    const qsToken = state.token ? `?token=${encodeURIComponent(state.token)}` : '';
    $('webhookUrl').textContent = `${window.location.origin}/api/notificacao-android${qsToken}`;
    if ($('webhookSmsUrl')) {
      $('webhookSmsUrl').textContent = `${window.location.origin}/api/sms-android${qsToken}`;
    }

    if (!window.AuraNativa && !window.isSecureContext && location.hostname !== 'localhost' && location.hostname !== '127.0.0.1') {
      elBannerHttps.classList.remove('hidden');
    }

    if (window.AuraNativa && $('statusPush')) {
      $('statusPush').textContent = '✅ Alertas nativos ativos. Toque para testar se falta alguma permissão.';
      $('btnPermNotif').textContent = 'Testar Permissões';
    }

    if ('serviceWorker' in navigator && window.isSecureContext) {
      navigator.serviceWorker
        .register('./sw.js')
        .then(() => {
          if ('Notification' in window && Notification.permission === 'granted') {
            inscreverWebPush({ silencioso: true });
          }
        })
        .catch(() => {});
    }

    if ('speechSynthesis' in window) {
      carregarVozes();
      window.speechSynthesis.onvoiceschanged = carregarVozes;
    }

    iniciarVidaDaCarinha();
    configurarDesbloqueioAudio();

    try {
      const estado = await api('/api/estado');
      atualizarEstadoLocal(estado);
      conectarEventosTempoReal();
    } catch (erro) {
      definirEstadoVisual('idle', 'Desconectado do servidor');
      if ($('statusWhatsApp')) $('statusWhatsApp').textContent = 'Aguardando conexão com token.';
      if ($('statusGoogle')) $('statusGoogle').textContent = 'Aguardando conexão com token.';
      if (/token/i.test(erro.message)) {
        elAssistantSpeech.textContent = window.AuraNativa?.abrirConfigServidor
          ? 'Faltou o Token de acesso! Toque aqui ou em 🌐 SERVIDOR no topo para colar o token.'
          : `Token inválido ou ausente (${erro.message}). Toque aqui para colar o token.`;
        elAssistantSpeech.style.cursor = 'pointer';
        elAssistantSpeech.onclick = () => {
          if (window.AuraNativa?.abrirConfigServidor) {
            window.AuraNativa.abrirConfigServidor();
            return;
          }
          const entrada = window.prompt('Cole o Token de acesso (ou o link completo com ?token=...):');
          if (!entrada) return;
          let tk = entrada.trim();
          try {
            const u = new URL(tk);
            if (u.searchParams.get('token')) tk = u.searchParams.get('token');
          } catch {
            // já é só o token
          }
          localStorage.setItem('assistente_token', tk);
          window.location.reload();
        };
      } else {
        elAssistantSpeech.textContent = `Não consegui conectar ao servidor: ${erro.message}`;
      }
    }
  }

  inicializar();
})();
