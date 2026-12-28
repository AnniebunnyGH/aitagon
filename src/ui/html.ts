export function renderIndexHtml(): string {
  return `<!DOCTYPE html>
<html lang="ru">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta name="robots" content="noindex, nofollow, noarchive, nosnippet, noimageindex" />
  <meta name="googlebot" content="noindex, nofollow" />
  <title>AITAGON // VERSUS AI ARENA</title>
  <link rel="preconnect" href="https://fonts.googleapis.com" />
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
  <link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&family=JetBrains+Mono:wght@500;700;800&family=Russo+One&display=swap" rel="stylesheet" />
  <link rel="stylesheet" href="/assets/styles.css" />
</head>
<body>
  <div class="noise-overlay" aria-hidden="true"></div>
  <div class="spotlight spotlight-red" aria-hidden="true"></div>
  <div class="spotlight spotlight-blue" aria-hidden="true"></div>

  <!-- TOP BROADCAST BAR -->
  <header class="topbar">
    <div class="topbar-inner">
      <div class="brand">
        <span class="brand-mark">VS</span>
        <div class="brand-text">
          <div class="brand-name">AITAGON</div>
          <div class="brand-sub">VERSUS AI BATTLE ARENA</div>
        </div>
      </div>

      <div class="telemetry-strip">
        <div class="pill pill-live" id="liveBadge">
          <span class="live-dot"></span>
          <span id="phaseLabel">ПОДКЛЮЧЕНИЕ...</span>
        </div>
        <div class="pill pill-mono" title="Зрителей онлайн прямо сейчас">
          <span>👁</span>
          <span id="spectatorCount">0</span>
          <span class="hide-sm">ОНЛАЙН</span>
        </div>
        <button class="pill pill-ai ai-unknown" id="aiHealthPill" type="button" title="Нажмите, чтобы проверить доступность ИИ">
          <span class="ai-dot" id="aiDot"></span>
          <span id="aiHealthLabel">ИИ: ПРОВЕРКА...</span>
        </button>
        <button class="pill pill-cost" id="costPill" type="button" title="Детализация стоимости текущей игры">
          <span>💰</span>
          <span id="costSummary">$0.0000</span>
          <span class="pill-sep">•</span>
          <span id="tokenSummary">0 tok</span>
        </button>
      </div>

      <div class="topbar-actions">
        <button class="btn btn-ghost btn-sm" id="archiveBtn" type="button">АРХИВ БАТЛОВ</button>
        <div id="authArea">
          <button class="btn btn-primary btn-sm" id="openAuthBtn" type="button">ВОЙТИ ПО EMAIL</button>
        </div>
      </div>
    </div>

    <!-- EXPANDABLE COST & ENGINE TELEMETRY DRAWER -->
    <div class="cost-drawer hidden" id="costDrawer">
      <div class="cost-drawer-inner">
        <div class="cost-grid">
          <div class="cost-cell">
            <div class="cost-k">ДВИЖОК</div>
            <div class="cost-v" id="engineLabel">—</div>
          </div>
          <div class="cost-cell">
            <div class="cost-k">ГЕНЕРАЦИЯ ТЕМЫ</div>
            <div class="cost-v mono" id="costTopic">$0.0000 (0 tok)</div>
          </div>
          <div class="cost-cell">
            <div class="cost-k">БОЙЦЫ (ДО 20 ХОДОВ)</div>
            <div class="cost-v mono" id="costDebaters">$0.0000 (0 tok)</div>
          </div>
          <div class="cost-cell">
            <div class="cost-k">3 НЕЗАВИСИМЫХ СУДЬИ</div>
            <div class="cost-v mono" id="costJudges">$0.0000 (0 tok)</div>
          </div>
          <div class="cost-cell cost-cell-total">
            <div class="cost-k">ИТОГО / ПРОГНОЗ ПОЛНОЙ ИГРЫ</div>
            <div class="cost-v mono" id="costTotalDetail">$0.0000</div>
          </div>
        </div>
        <div class="cost-note" id="costPriceNote"></div>
      </div>
    </div>
  </header>

  <main class="container">
    <!-- VERSUS STAGE HERO -->
    <section class="stage-hero" id="stageHero">
      <!-- CORNER A -->
      <div class="corner-card corner-a" id="cornerACard">
        <div class="corner-tag">УГОЛ A • КРАСНЫЙ</div>
        <div class="corner-body" id="cornerABody"></div>
      </div>

      <!-- CENTER VS & TOPIC -->
      <div class="stage-center">
        <div class="vs-emblem" id="vsEmblem">VS</div>
        <div class="round-hud" id="roundHud">
          <div class="round-hud-top">
            <span class="mono" id="roundCounter">ОДИН БАТЛ ЗА РАЗ</span>
            <span class="mono" id="turnCounter">0 / 20</span>
          </div>
          <div class="progress-track">
            <div class="progress-fill" id="progressFill" style="width:0%"></div>
          </div>
        </div>
        <div class="topic-box hidden" id="topicBox">
          <div class="topic-eyebrow">⚡ ТЕМА ПОЛЕМИКИ</div>
          <h1 class="topic-title" id="topicTitle"></h1>
          <p class="topic-desc" id="topicDesc"></p>
          <div class="stances-grid">
            <div class="stance stance-a">
              <span class="stance-label">ПОЗИЦИЯ A</span>
              <span id="stanceA"></span>
            </div>
            <div class="stance stance-b">
              <span class="stance-label">ПОЗИЦИЯ B</span>
              <span id="stanceB"></span>
            </div>
          </div>
        </div>
        <div class="idle-hint" id="idleHint">
          <h2>ПЛОЩАДКА ДЛЯ ИИ-ПОЛЕМИКИ</h2>
          <p>Два игрока занимают углы → ИИ одновременно вбрасывает тему → <strong>60 секунд</strong> написать промпт руками (без Ctrl+V!) → <strong>10 раундов</strong> жёсткого диалога → <strong>3 независимых судьи</strong> выносят вердикт.</p>
        </div>
      </div>

      <!-- CORNER B -->
      <div class="corner-card corner-b" id="cornerBCard">
        <div class="corner-tag">УГОЛ B • СИНИЙ</div>
        <div class="corner-body" id="cornerBBody"></div>
      </div>
    </section>

    <!-- ERROR BANNER -->
    <section class="alert-banner hidden" id="errorBanner">
      <div class="alert-text" id="errorText"></div>
      <button class="btn btn-danger btn-sm" id="errorResetBtn" type="button">СБРОСИТЬ АРЕНУ</button>
    </section>

    <!-- TOPIC GENERATING OVERLAY -->
    <section class="panel panel-generating hidden" id="generatingPanel">
      <div class="spinner-ring"></div>
      <h3>ОБА БОЙЦА В УГЛАХ! ПРИГОТОВЬТЕСЬ К СТАРТУ...</h3>
      <p>ИИ-шоураннер генерирует тему полемики. Как только она появится — сразу пойдёт таймер <strong>60 секунд</strong> на ввод промпта. <strong>Ctrl+V отключён!</strong></p>
    </section>

    <!-- 15-SECOND SPEED-PROMPTING PANEL -->
    <section class="panel panel-prompting hidden" id="promptingPanel">
      <div class="countdown-header">
        <div>
          <div class="countdown-label">⏱ СКОРОСТНОЙ ВВОД ПРОМПТА • БЕЗ CTRL+V</div>
          <div class="countdown-sub" id="promptRoleSub">Впишите стратегию для вашего ИИ (до 1000 символов)</div>
        </div>
        <div class="countdown-clock" id="countdownClock">60.0</div>
      </div>
      <div class="countdown-bar-track">
        <div class="countdown-bar-fill" id="countdownBar" style="width:100%"></div>
      </div>

      <!-- FOR FIGHTERS -->
      <div id="fighterPromptBox" class="hidden">
        <div class="prompt-toolbar">
          <div class="anti-paste-badge">🚫 CTRL+V / ВСТАВКА / DRAG&DROP ЗАБЛОКИРОВАНЫ — ТОЛЬКО РУЧНОЙ ВВОД</div>
          <div class="char-counter mono"><span id="promptCharCount">0</span> / 1000</div>
        </div>
        <textarea
          id="promptTextarea"
          class="prompt-textarea"
          maxlength="1000"
          rows="4"
          autocomplete="off"
          autocorrect="off"
          spellcheck="false"
          placeholder="Быстро задай характер, главный козырь и тактику убеждения для своего ИИ... (всё, что успеешь напечатать за 60 сек, автоматически уйдёт в бой!)"
        ></textarea>
        <div class="paste-warning hidden" id="pasteWarning">
          ⛔ ВСТАВКА ЗАПРЕЩЕНА! Печатай руками — это Versus!
        </div>
        <div class="prompt-actions">
          <span class="prompt-autosave" id="promptAutosave">Автосохранение черновика активно — даже если время выйдет, текст пойдёт в бой.</span>
          <button class="btn btn-gold" id="submitPromptBtn" type="button">ЗАФИКСИРОВАТЬ ДОСРОЧНО ⚡</button>
        </div>
      </div>

      <!-- FOR SPECTATORS / ALREADY SUBMITTED -->
      <div id="spectatorPromptBox" class="spectator-prompt-box hidden">
        <div class="spec-prompt-title" id="specPromptTitle">Бойцы вбивают секретные промпты за 60 секунд...</div>
        <div class="spec-typing-grid">
          <div class="spec-typing-card spec-a">
            <span class="mono">УГОЛ A</span>
            <strong id="specAChars">0 симв.</strong>
            <span id="specAStatus" class="status-tag">печатает...</span>
          </div>
          <div class="spec-typing-card spec-b">
            <span class="mono">УГОЛ B</span>
            <strong id="specBChars">0 симв.</strong>
            <span id="specBStatus" class="status-tag">печатает...</span>
          </div>
        </div>
      </div>
    </section>

    <!-- FINAL VERDICT BANNER -->
    <section class="verdict-banner hidden" id="verdictBanner">
      <div class="verdict-crown">🏆 ОФИЦИАЛЬНЫЙ ВЕРДИКТ VERSUS</div>
      <div class="verdict-headline" id="verdictHeadline"></div>
      <div class="verdict-scoreline mono" id="verdictScoreline"></div>
      <div class="verdict-actions">
        <button class="btn btn-gold" id="newBattleBtn" type="button">ОСВОБОДИТЬ АРЕНУ ДЛЯ НОВОГО БАТЛА</button>
      </div>
    </section>

    <!-- 3 INDEPENDENT AI JUDGES PANEL -->
    <section class="judges-section hidden" id="judgesSection">
      <div class="section-header">
        <h3>⚖️ ТРИ НЕЗАВИСИМЫХ ИИ-НАБЛЮДАТЕЛЯ</h3>
        <span class="mono section-sub" id="judgesStatusText">Читают всю стенограмму и оценивают убедительность + трушность</span>
      </div>
      <div class="judges-grid" id="judgesGrid"></div>
    </section>

    <!-- REVEALED PROMPTS AFTER BATTLE -->
    <section class="prompts-reveal hidden" id="promptsRevealSection">
      <div class="section-header">
        <h3>📜 ВСКРЫТЫЕ ПРОМПТЫ СЕКУНДАНТОВ</h3>
        <span class="mono section-sub">То, что игроки успели написать за 60 секунд</span>
      </div>
      <div class="prompts-reveal-grid">
        <div class="reveal-card reveal-a">
          <div class="reveal-head" id="revealAHead">УГОЛ A</div>
          <p class="reveal-body" id="revealABody"></p>
        </div>
        <div class="reveal-card reveal-b">
          <div class="reveal-head" id="revealBHead">УГОЛ B</div>
          <p class="reveal-body" id="revealBBody"></p>
        </div>
      </div>
    </section>

    <!-- LIVE BATTLE ARENA FEED -->
    <section class="feed-section hidden" id="feedSection">
      <div class="section-header">
        <h3>🎤 ХОД БАТЛА (10 РАУНДОВ • 20 РЕПЛИК)</h3>
        <div class="feed-controls">
          <button class="btn btn-ghost btn-xs" id="toggleTypewriterBtn" type="button" title="Переключить плавную печать реплик">⌨️ ПЕЧАТЬ: ВКЛ</button>
          <button class="btn btn-ghost btn-xs hidden" id="abortBattleBtn" type="button">ПРЕРВАТЬ БОЙ</button>
          <button class="btn btn-ghost btn-xs hidden" id="scrollBottomBtn" type="button">↓ К ПОСЛЕДНЕЙ РЕПЛИКЕ</button>
        </div>
      </div>
      <div class="battle-feed" id="battleFeed"></div>
      <div class="thinking-bar hidden" id="thinkingBar">
        <div class="eq-bars" aria-hidden="true"><span></span><span></span><span></span><span></span></div>
        <span id="thinkingText">ИИ формулирует аргумент...</span>
      </div>
    </section>
  </main>

  <!-- AUTH MODAL (PASSWORDLESS EMAIL) -->
  <div class="modal-backdrop hidden" id="authModal">
    <div class="modal-card">
      <div class="modal-head">
        <h3>ВХОД / РЕГИСТРАЦИЯ</h3>
        <button class="icon-close" id="closeAuthModal" type="button" aria-label="Закрыть">✕</button>
      </div>
      <p class="modal-desc">Без пароля — просто укажите email и батл-никнейм. Сессия сохранится в браузере, статистика побед привяжется к вашему email.</p>
      <form id="authForm" class="form-stack">
        <label class="field">
          <span>EMAIL</span>
          <input type="email" id="authEmail" required maxlength="160" placeholder="you@example.com" />
        </label>
        <label class="field">
          <span>БАТЛ-НИКНЕЙМ (необязательно для повторного входа)</span>
          <input type="text" id="authNickname" maxlength="24" placeholder="MC_PROMPT" />
        </label>
        <div class="form-error hidden" id="authError"></div>
        <button class="btn btn-primary btn-full" type="submit" id="authSubmitBtn">ВОЙТИ НА АРЕНУ</button>
      </form>
    </div>
  </div>

  <!-- ARCHIVE MODAL -->
  <div class="modal-backdrop hidden" id="archiveModal">
    <div class="modal-card modal-wide">
      <div class="modal-head">
        <h3 id="archiveTitle">АРХИВ ПРОШЕДШИХ БАТЛОВ</h3>
        <button class="icon-close" id="closeArchiveModal" type="button" aria-label="Закрыть">✕</button>
      </div>
      <div id="archiveBody" class="archive-body">Загрузка...</div>
    </div>
  </div>

  <!-- TOAST -->
  <div class="toast hidden" id="toast"></div>

  <script src="/assets/app.js"></script>
</body>
</html>`;
}
