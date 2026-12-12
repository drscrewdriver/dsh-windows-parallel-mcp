# strings.ps1 -- every human-visible string the HUD draws, in one table per language.
#
# WHY THIS FILE EXISTS. The HUD is the one surface this product shows to a person who is not reading
# code: "an agent is about to use your mouse", "the interrupt key is Ctrl+Alt+X", "returned". Those
# sentences were hardcoded Chinese in hud.ps1, while the repository ships ten languages of README,
# INSTALL and CHANGELOG. A user who reads the English README and then sees a Chinese HUD has been told
# two different things about who this product is for.
#
# WHY A PS1 TABLE AND NOT A JSON FILE. The HUD's window is created inside its own runspace, and a file
# read there is one more thing that can fail on a locked-down machine. This file is dot-sourced by
# hud.ps1 in the SAME session that compiles the window, so the words are in memory before the window
# exists. It is also the shape the rest of this engine already uses (one file, one table, no loader).
#
# THE CONTRACT, which the gate enforces:
#   * every table has EXACTLY the keys in $WpmHudKeys -- no more, no fewer;
#   * no value is empty;
#   * only the zh table contains CJK code points (a half-translated table is how "Translated" becomes a
#     lie: the missing key falls back to the key NAME, which is visible, not silent);
#   * Get-WpmHudWord returns the KEY ITSELF when it has no word, so a missing translation reads as
#     `armingLine` on screen -- obviously wrong, never plausibly wrong.
#
# PLACEHOLDERS are {0}, {1}, ... and are formatted by the caller with -f. They are part of the contract:
# a translation that drops {0} loses the number it was supposed to show, so the gate checks the
# placeholder set of every value against the English one.

$script:WpmHudKeys = @(
  'armingLine',    # {0} = the action being attempted
  'chordCancel',   # the hint next to the keycap while arming
  'chordMissing',  # shown as TEXT when no chord registered
  'activeLine',    # {0} = the action, {1} = elapsed seconds, {2} = limit seconds
  'injected',      # {0} = characters injected so far
  'returned',      # the done line
  'chordActive',   # the hint next to the keycap while active
  'btnCancel',
  'btnStop',
  'btnDone'
)

# The ten languages the repository already ships docs in. Keys are the LANGUAGE TAGS, matching the
# primary subtag of a locale: 'zh-CN' resolves to 'zh', 'pt-BR' to 'pt', anything unknown to 'en'.
$script:WpmHudStrings = @{
  en = @{
    armingLine   = 'About to use your mouse/keyboard/focus · {0}'
    chordCancel  = 'to cancel'
    chordMissing = 'No interrupt key available -- use the button'
    activeLine   = 'In use · {0} · {1}s of {2}s'
    injected     = '{0} characters injected'
    returned     = 'Returned: the cursor is back'
    chordActive  = 'to interrupt'
    btnCancel    = 'Cancel'
    btnStop      = 'Stop'
    btnDone      = 'Done'
  }
  zh = @{
    armingLine   = '即将使用你的鼠标/键盘/焦点 · {0}'
    chordCancel  = '可取消'
    chordMissing = '中断键不可用，请点按钮'
    activeLine   = '占用中 · {0} · 已用 {1}s / 上限 {2}s'
    injected     = '已注入 {0} 字'
    returned     = '已归还：光标已复位'
    chordActive  = '可中断'
    btnCancel    = '取消'
    btnStop      = '停止'
    btnDone      = '完成'
  }
  ja = @{
    armingLine   = 'マウス/キーボード/フォーカスを使用します · {0}'
    chordCancel  = 'でキャンセル'
    chordMissing = '中断キーがありません -- ボタンを使用してください'
    activeLine   = '使用中 · {0} · {1}秒 / 上限 {2}秒'
    injected     = '{0} 文字を入力しました'
    returned     = '返却済み: カーソルを戻しました'
    chordActive  = 'で中断'
    btnCancel    = 'キャンセル'
    btnStop      = '停止'
    btnDone      = '完了'
  }
  ko = @{
    armingLine   = '마우스/키보드/포커스를 사용합니다 · {0}'
    chordCancel  = '취소'
    chordMissing = '중단 키가 없습니다 -- 버튼을 사용하세요'
    activeLine   = '사용 중 · {0} · {1}초 / 최대 {2}초'
    injected     = '{0}자 입력됨'
    returned     = '반환됨: 커서가 복원되었습니다'
    chordActive  = '중단'
    btnCancel    = '취소'
    btnStop      = '중지'
    btnDone      = '완료'
  }
  fr = @{
    armingLine   = 'Utilisation imminente de votre souris/clavier/focus · {0}'
    chordCancel  = 'pour annuler'
    chordMissing = 'Aucune touche d''interruption -- utilisez le bouton'
    activeLine   = 'En cours · {0} · {1}s sur {2}s'
    injected     = '{0} caractères injectés'
    returned     = 'Rendu : le curseur est revenu'
    chordActive  = 'pour interrompre'
    btnCancel    = 'Annuler'
    btnStop      = 'Arrêter'
    btnDone      = 'Terminé'
  }
  de = @{
    armingLine   = 'Maus/Tastatur/Fokus wird gleich benutzt · {0}'
    chordCancel  = 'zum Abbrechen'
    chordMissing = 'Keine Abbruchtaste verfügbar -- bitte die Schaltfläche nutzen'
    activeLine   = 'In Benutzung · {0} · {1}s von {2}s'
    injected     = '{0} Zeichen eingefügt'
    returned     = 'Zurückgegeben: der Cursor ist wieder da'
    chordActive  = 'zum Unterbrechen'
    btnCancel    = 'Abbrechen'
    btnStop      = 'Stopp'
    btnDone      = 'Fertig'
  }
  it = @{
    armingLine   = 'Sto per usare mouse/tastiera/focus · {0}'
    chordCancel  = 'per annullare'
    chordMissing = 'Nessun tasto di interruzione -- usa il pulsante'
    activeLine   = 'In uso · {0} · {1}s su {2}s'
    injected     = '{0} caratteri inseriti'
    returned     = 'Restituito: il cursore è tornato'
    chordActive  = 'per interrompere'
    btnCancel    = 'Annulla'
    btnStop      = 'Ferma'
    btnDone      = 'Fatto'
  }
  es = @{
    armingLine   = 'A punto de usar tu ratón/teclado/enfoque · {0}'
    chordCancel  = 'para cancelar'
    chordMissing = 'No hay tecla de interrupción -- usa el botón'
    activeLine   = 'En uso · {0} · {1}s de {2}s'
    injected     = '{0} caracteres inyectados'
    returned     = 'Devuelto: el cursor ha vuelto'
    chordActive  = 'para interrumpir'
    btnCancel    = 'Cancelar'
    btnStop      = 'Detener'
    btnDone      = 'Hecho'
  }
  pt = @{
    armingLine   = 'Prestes a usar seu mouse/teclado/foco · {0}'
    chordCancel  = 'para cancelar'
    chordMissing = 'Nenhuma tecla de interrupção -- use o botão'
    activeLine   = 'Em uso · {0} · {1}s de {2}s'
    injected     = '{0} caracteres injetados'
    returned     = 'Devolvido: o cursor voltou'
    chordActive  = 'para interromper'
    btnCancel    = 'Cancelar'
    btnStop      = 'Parar'
    btnDone      = 'Concluído'
  }
  ru = @{
    armingLine   = 'Сейчас будут использованы мышь/клавиатура/фокус · {0}'
    chordCancel  = 'чтобы отменить'
    chordMissing = 'Клавиша прерывания недоступна -- используйте кнопку'
    activeLine   = 'Используется · {0} · {1}с из {2}с'
    injected     = 'Введено символов: {0}'
    returned     = 'Возвращено: курсор на месте'
    chordActive  = 'чтобы прервать'
    btnCancel    = 'Отмена'
    btnStop      = 'Стоп'
    btnDone      = 'Готово'
  }
}

$script:WpmHudLangs = @('en', 'zh', 'ja', 'ko', 'fr', 'de', 'it', 'es', 'pt', 'ru')

# Resolve a language tag to one of the ten, by PRIMARY SUBTAG. 'zh-CN' -> 'zh', 'pt-BR' -> 'pt',
# 'en-US' -> 'en', 'xx' -> 'en'. The default is English rather than the system locale on purpose: a
# caller that has not told us what the interface language is gets the language the code is written in,
# not a guess about the desktop -- guessing is how a Japanese desktop gets German.
function Resolve-WpmHudLang {
  param([string]$Lang)
  if ([string]::IsNullOrWhiteSpace($Lang)) { return 'en' }
  $primary = ([string]$Lang).Trim().ToLowerInvariant()
  $cut = $primary.IndexOfAny([char[]]@('-', '_'))
  if ($cut -ge 0) { $primary = $primary.Substring(0, $cut) }
  if ($script:WpmHudLangs -contains $primary) { return $primary }
  return 'en'
}

# THE WORD, OR THE KEY ITSELF. Returning the key when it is missing is deliberate: a half-loaded table
# then shows `armingLine` on screen, which is obviously broken, instead of falling back to English
# mid-sentence or (worse) to an empty label that looks like a layout bug.
function Get-WpmHudWord {
  param([string]$Lang, [string]$Key)
  $l = Resolve-WpmHudLang -Lang $Lang
  $table = $script:WpmHudStrings[$l]
  if ($table -and $table.ContainsKey($Key)) {
    $v = [string]$table[$Key]
    if (-not [string]::IsNullOrEmpty($v)) { return $v }
  }
  return [string]$Key
}
