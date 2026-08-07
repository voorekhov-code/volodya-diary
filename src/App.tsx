import { useEffect, useRef, useState, type ChangeEvent, type KeyboardEvent } from 'react'
import { supabase } from './lib/supabase'

interface Attachment {
  name: string
  url: string
  type: 'image' | 'audio'
  path?: string
}

interface PendingAttachment extends Attachment {
  file: File
}

interface DiaryEntry {
  id: number
  date: string
  time: string
  title: string
  body: string
  tags: string[]
  attachments: Attachment[]
}

interface DiaryEntryRow {
  id: number
  entry_date: string
  entry_time: string
  title: string
  body: string
  tags: string[] | null
  attachments: Attachment[] | null
}

const ADMIN_LOGIN_HASH = 'd82494f05d6917ba02f7aaa29689ccb444bb73f20380876cb05d1f37537b7892'
const ADMIN_PASS_HASH = 'b0fe84d066fef5d3da5d3c06328d01a7743d0db671d030e0ca77e50ab1315bbf'
const GUEST_LOGIN_HASH = 'f054cfcb3f1cdb5c350cbf50f13d4f54e5045d09e1026dd619b08f5bad84c1b4'
const GUEST_PASS_HASH = 'ae5646cd90e347a3e4140a6ac9c020ec1fa6064751bced108871e80fc3f737f1'
const STORAGE_GUEST_AUTH = 'interactive-diary:guest-auth'
const STORAGE_ADMIN_AUTH = 'interactive-diary:admin-auth'
const MEDIA_BUCKET = 'diary-media'
const MAX_ATTACHMENTS = 3
const DEV_ENTRY_ID_WITH_MEDIA = 1
const DEV_TEST_ATTACHMENTS: Attachment[] = [
  {
    name: '2026-08-07 13.48.47.jpg',
    url: '/test-media/2026-08-07-13-48-47.jpg',
    type: 'image',
  },
  {
    name: 'Death Grips - Culture Shock.mp3',
    url: '/test-media/death-grips-culture-shock.mp3',
    type: 'audio',
  },
]

function pad(n: number) { return String(n).padStart(2, '0') }

function nowDateStr() {
  const d = new Date()
  return `${d.getFullYear()}.${pad(d.getMonth() + 1)}.${pad(d.getDate())}`
}

function nowTimeStr() {
  const d = new Date()
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
}

async function sha256Hex(value: string) {
  const data = new TextEncoder().encode(value)
  const hashBuffer = await crypto.subtle.digest('SHA-256', data)
  return Array.from(new Uint8Array(hashBuffer))
    .map(byte => byte.toString(16).padStart(2, '0'))
    .join('')
}

function sanitizeFileName(name: string) {
  return name.toLowerCase().replace(/[^a-z0-9._-]+/g, '-')
}

function attachmentTypeForFile(file: File): Attachment['type'] | null {
  if (file.type.startsWith('image/')) return 'image'
  if (file.type === 'audio/mpeg' || file.type === 'audio/mp3') return 'audio'
  return null
}

function rowToEntry(row: DiaryEntryRow): DiaryEntry {
  return {
    id: row.id,
    date: row.entry_date,
    time: row.entry_time,
    title: row.title,
    body: row.body,
    tags: row.tags ?? [],
    attachments: row.attachments ?? [],
  }
}

function injectDevAttachments(entries: DiaryEntry[]) {
  if (!import.meta.env.DEV) return entries

  return entries.map(entry => (
    entry.id === DEV_ENTRY_ID_WITH_MEDIA
      ? { ...entry, attachments: DEV_TEST_ATTACHMENTS }
      : entry
  ))
}

const INITIAL_ENTRIES: Omit<DiaryEntryRow, 'id'>[] = [
  {
    entry_date: '1986.03.12',
    entry_time: '22:47:09',
    title: 'Первая запись',
    tags: ['начало', 'мысли'],
    body: 'Купил этот терминал у Вилсона в магазине подержанной электроники на Кленовой. Экран мигает, когда мимо проезжает грузовик.\n\nРешил вести здесь дневник. Кажется, это надёжнее бумаги. Зелёный свет не даёт чувствовать себя одиноким в темноте.',
    attachments: [],
  },
  {
    entry_date: '1986.03.15',
    entry_time: '02:07:33',
    title: 'Не мог уснуть',
    tags: ['ночь', 'мысли'],
    body: 'Снова дождь. Квартира издаёт ночью звуки, которым я не могу найти объяснение — трубы, или что-то за стенами.\n\nНачал новую книгу. Оставил её раскрытой на странице 47, потому что нужно было написать это вместо неё. Некоторые мысли не ждут утра.',
    attachments: [],
  },
  {
    entry_date: '1986.03.23',
    entry_time: '19:55:02',
    title: 'Рутина',
    tags: ['работа', 'быт'],
    body: 'Работа. Метро. Дом. Ужин из консервной банки. Терминал гудит в углу, словно дышит.\n\nКажется, его общество я предпочитаю большинству людей. Это, наверное, о чём-то говорит.',
    attachments: [],
  },
  {
    entry_date: '1986.04.01',
    entry_time: '00:12:44',
    title: 'Странный свет',
    tags: ['тайна', 'ночь', 'наблюдение'],
    body: 'Увидел кое-что странное по дороге домой. Свет в здании напротив — мигал по какой-то схеме, медленно и намеренно.\n\nПростоял на морозе двадцать минут. Потом свет погас. Завтра посмотрю снова. Всё равно не засну.',
    attachments: [],
  },
  {
    entry_date: '1986.04.08',
    entry_time: '21:30:17',
    title: 'Без темы',
    tags: ['быт'],
    body: 'Сегодня не произошло ничего примечательного. Это и есть запись. Некоторые дни стоит фиксировать именно потому, что они были обычными — доказательство того, что обычное ещё было возможным.',
    attachments: [],
  },
]

type Mode = 'view' | 'compose'

export default function App() {
  const [entries, setEntries] = useState<DiaryEntry[]>([])
  const [selectedId, setSelectedId] = useState<number | null>(null)
  const [mode, setMode] = useState<Mode>('view')
  const [clock, setClock] = useState(nowTimeStr)
  const [booting, setBooting] = useState(true)
  const [authReady, setAuthReady] = useState(false)
  const [deleteConfirm, setDeleteConfirm] = useState(false)
  const [activeTag, setActiveTag] = useState<string | null>(null)
  const [isGuestAuthenticated, setIsGuestAuthenticated] = useState(false)
  const [guestUser, setGuestUser] = useState('')
  const [guestPass, setGuestPass] = useState('')
  const [guestError, setGuestError] = useState(false)
  const [isLoadingEntries, setIsLoadingEntries] = useState(true)
  const [syncError, setSyncError] = useState<string | null>(null)
  const [isSaving, setIsSaving] = useState(false)

  const [isAdmin, setIsAdmin] = useState(false)
  const [showLogin, setShowLogin] = useState(false)
  const [loginUser, setLoginUser] = useState('')
  const [loginPass, setLoginPass] = useState('')
  const [loginError, setLoginError] = useState(false)

  const [newTitle, setNewTitle] = useState('')
  const [newBody, setNewBody] = useState('')
  const [newDate, setNewDate] = useState('')
  const [newTime, setNewTime] = useState('')
  const [tagInput, setTagInput] = useState('')
  const [newTags, setNewTags] = useState<string[]>([])
  const [pendingAttachments, setPendingAttachments] = useState<PendingAttachment[]>([])
  const [expandedImage, setExpandedImage] = useState<Attachment | null>(null)

  const [typed, setTyped] = useState('')
  const [isTyping, setIsTyping] = useState(false)

  const titleRef = useRef<HTMLInputElement>(null)
  const loginUserRef = useRef<HTMLInputElement>(null)
  const guestUserRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    const id = setInterval(() => setClock(nowTimeStr()), 1000)
    return () => clearInterval(id)
  }, [])

  useEffect(() => {
    const guestAuthed = localStorage.getItem(STORAGE_GUEST_AUTH) === 'true'
    const adminAuthed = localStorage.getItem(STORAGE_ADMIN_AUTH) === 'true'

    setIsGuestAuthenticated(guestAuthed)
    setIsAdmin(adminAuthed)
    setBooting(!guestAuthed)
    setAuthReady(true)
  }, [])

  useEffect(() => {
    if (!authReady || isGuestAuthenticated) return
    const id = setTimeout(() => setBooting(false), 2900)
    return () => clearTimeout(id)
  }, [authReady, isGuestAuthenticated])

  useEffect(() => {
    if (!booting && !isGuestAuthenticated) {
      const id = setTimeout(() => guestUserRef.current?.focus(), 80)
      return () => clearTimeout(id)
    }
  }, [booting, isGuestAuthenticated])

  useEffect(() => {
    if (!supabase) {
      setSyncError('Supabase не настроен. Добавь VITE_SUPABASE_URL и VITE_SUPABASE_ANON_KEY в .env.local.')
      setIsLoadingEntries(false)
      return
    }

    let cancelled = false

    const loadEntries = async () => {
      setIsLoadingEntries(true)
      setSyncError(null)

      const { data, error } = await supabase
        .from('diary_entries')
        .select('*')
        .order('id', { ascending: true })

      if (cancelled) return

      if (error) {
        setSyncError(error.message)
        setIsLoadingEntries(false)
        return
      }

      let rows = (data ?? []) as DiaryEntryRow[]

      if (rows.length === 0) {
        const seed = await supabase
          .from('diary_entries')
          .insert(INITIAL_ENTRIES)
          .select('*')
          .order('id', { ascending: true })

        if (cancelled) return

        if (seed.error) {
          setSyncError(seed.error.message)
          setIsLoadingEntries(false)
          return
        }

        rows = (seed.data ?? []) as DiaryEntryRow[]
      }

      const nextEntries = injectDevAttachments(rows.map(rowToEntry))
      setEntries(nextEntries)
      setSelectedId(nextEntries.at(-1)?.id ?? null)
      setIsLoadingEntries(false)
    }

    void loadEntries()

    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    if (entries.length === 0) {
      if (selectedId !== null) setSelectedId(null)
      return
    }

    if (selectedId === null || !entries.some(entry => entry.id === selectedId)) {
      setSelectedId(entries[entries.length - 1].id)
    }
  }, [entries, selectedId])

  useEffect(() => {
    return () => {
      pendingAttachments.forEach(attachment => URL.revokeObjectURL(attachment.url))
    }
  }, [pendingAttachments])

  const selectedEntry = entries.find(entry => entry.id === selectedId) ?? entries[entries.length - 1] ?? null

  useEffect(() => {
    if (mode !== 'view' || !selectedEntry) return
    const text = selectedEntry.body
    setTyped('')
    setIsTyping(true)
    let i = 0
    let timerId: ReturnType<typeof setTimeout>

    const next = () => {
      if (i >= text.length) {
        setIsTyping(false)
        return
      }

      const r = Math.random()
      let delay: number

      if (r < 0.04) {
        delay = 180 + Math.random() * 220
      } else if (r < 0.12) {
        delay = 60 + Math.random() * 80
      } else {
        const burst = Math.floor(Math.random() * 4) + 1
        i = Math.min(i + burst - 1, text.length)
        delay = 5 + Math.random() * 18
      }

      i++
      setTyped(text.slice(0, i))
      timerId = setTimeout(next, delay)
    }

    timerId = setTimeout(next, 40)
    return () => clearTimeout(timerId)
  }, [selectedEntry, mode])

  const allTags = Array.from(new Set(entries.flatMap(entry => entry.tags))).sort()
  const filteredEntries = activeTag ? entries.filter(entry => entry.tags.includes(activeTag)) : entries

  const handleSelectEntry = (id: number) => {
    setSelectedId(id)
    setMode('view')
  }

  const handleNew = () => {
    if (!isAdmin) {
      setShowLogin(true)
      return
    }

    pendingAttachments.forEach(attachment => URL.revokeObjectURL(attachment.url))
    setMode('compose')
    setNewTitle('')
    setNewBody('')
    setNewDate(nowDateStr())
    setNewTime(nowTimeStr().slice(0, 5))
    setNewTags([])
    setTagInput('')
    setPendingAttachments([])
    setTimeout(() => titleRef.current?.focus(), 80)
  }

  const handleSave = async () => {
    if (!newBody.trim() || !supabase) return

    setIsSaving(true)
    setSyncError(null)

    const uploadedAttachments: Attachment[] = []

    for (const attachment of pendingAttachments) {
      const filePath = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}-${sanitizeFileName(attachment.file.name)}`
      const upload = await supabase.storage
        .from(MEDIA_BUCKET)
        .upload(filePath, attachment.file, { upsert: false })

      if (upload.error) {
        setIsSaving(false)
        setSyncError(upload.error.message)
        return
      }

      const { data: publicData } = supabase.storage.from(MEDIA_BUCKET).getPublicUrl(filePath)
      uploadedAttachments.push({
        name: attachment.name,
        type: attachment.type,
        url: publicData.publicUrl,
        path: filePath,
      })
    }

    const payload: {
      entry_date: string
      entry_time: string
      title: string
      body: string
      tags: string[]
      attachments?: Attachment[]
    } = {
      entry_date: newDate || nowDateStr(),
      entry_time: newTime || nowTimeStr(),
      title: newTitle.trim() || '[ без заголовка ]',
      body: newBody,
      tags: newTags,
    }

    if (uploadedAttachments.length > 0) {
      payload.attachments = uploadedAttachments
    }

    const { data, error } = await supabase
      .from('diary_entries')
      .insert(payload)
      .select('*')
      .single()

    setIsSaving(false)

    if (error) {
      setSyncError(error.message)
      return
    }

    const entry = rowToEntry(data as DiaryEntryRow)
    setEntries(prev => [...prev, entry])
    setSelectedId(entry.id)
    setNewTitle('')
    setNewBody('')
    setNewDate('')
    setNewTime('')
    setNewTags([])
    setTagInput('')
    pendingAttachments.forEach(attachment => URL.revokeObjectURL(attachment.url))
    setPendingAttachments([])
    setMode('view')
  }

  const handleAddTag = () => {
    const tag = tagInput.trim().toLowerCase().replace(/\s+/g, '-')
    if (tag && !newTags.includes(tag)) setNewTags(prev => [...prev, tag])
    setTagInput('')
  }

  const handleTagInputKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter' || e.key === ',') {
      e.preventDefault()
      handleAddTag()
    }
  }

  const handleAttachmentInput = (e: ChangeEvent<HTMLInputElement>) => {
    const incomingFiles = Array.from(e.target.files ?? [])
    if (incomingFiles.length === 0) return

    const nextAttachments = incomingFiles
      .slice(0, Math.max(0, MAX_ATTACHMENTS - pendingAttachments.length))
      .flatMap(file => {
        const type = attachmentTypeForFile(file)
        if (!type) return []

        return [{
          file,
          name: file.name,
          type,
          url: URL.createObjectURL(file),
        } satisfies PendingAttachment]
      })

    setPendingAttachments(prev => [...prev, ...nextAttachments])
    e.target.value = ''
  }

  const handleRemovePendingAttachment = (url: string) => {
    setPendingAttachments(prev => {
      const target = prev.find(attachment => attachment.url === url)
      if (target) URL.revokeObjectURL(target.url)
      return prev.filter(attachment => attachment.url !== url)
    })
  }

  const handleDelete = async () => {
    if (!supabase || selectedId === null || entries.length <= 1) {
      setDeleteConfirm(false)
      return
    }

    setSyncError(null)

    if (selectedEntry?.attachments.length) {
      const paths = selectedEntry.attachments
        .map(attachment => attachment.path)
        .filter((path): path is string => Boolean(path))

      if (paths.length) {
        const removal = await supabase.storage.from(MEDIA_BUCKET).remove(paths)
        if (removal.error) setSyncError(removal.error.message)
      }
    }

    const { error } = await supabase.from('diary_entries').delete().eq('id', selectedId)

    if (error) {
      setSyncError(error.message)
      setDeleteConfirm(false)
      return
    }

    const remaining = entries.filter(entry => entry.id !== selectedId)
    setEntries(remaining)
    setSelectedId(remaining.at(-1)?.id ?? null)
    if (activeTag && !remaining.some(entry => entry.tags.includes(activeTag))) setActiveTag(null)
    setDeleteConfirm(false)
  }

  const handleLogin = async () => {
    const [userHash, passHash] = await Promise.all([
      sha256Hex(loginUser.trim()),
      sha256Hex(loginPass),
    ])

    if (userHash === ADMIN_LOGIN_HASH && passHash === ADMIN_PASS_HASH) {
      setIsAdmin(true)
      localStorage.setItem(STORAGE_ADMIN_AUTH, 'true')
      setShowLogin(false)
      setLoginError(false)
      setLoginUser('')
      setLoginPass('')
    } else {
      setLoginError(true)
    }
  }

  const handleGuestLogin = async () => {
    const [userHash, passHash] = await Promise.all([
      sha256Hex(guestUser.trim()),
      sha256Hex(guestPass),
    ])

    if (userHash === GUEST_LOGIN_HASH && passHash === GUEST_PASS_HASH) {
      setIsGuestAuthenticated(true)
      localStorage.setItem(STORAGE_GUEST_AUTH, 'true')
      setGuestError(false)
      setGuestUser('')
      setGuestPass('')
    } else {
      setGuestError(true)
    }
  }

  const handleLogout = () => {
    setIsAdmin(false)
    localStorage.removeItem(STORAGE_ADMIN_AUTH)
    if (mode === 'compose') setMode('view')
  }

  const handleGlobalKey = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      if (expandedImage) {
        setExpandedImage(null)
        return
      }
      if (deleteConfirm) {
        setDeleteConfirm(false)
        return
      }
      if (showLogin) {
        setShowLogin(false)
        setLoginError(false)
        return
      }
      if (mode === 'compose') setMode('view')
    }
    if (e.key === 'Enter' && e.ctrlKey && mode === 'compose') void handleSave()
  }

  const handleLoginKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') void handleLogin()
    if (e.key === 'Escape') {
      setShowLogin(false)
      setLoginError(false)
    }
  }

  const handleGuestLoginKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') void handleGuestLogin()
  }

  return (
    <div className="crt-wrapper" onKeyDown={handleGlobalKey} tabIndex={-1}>
      <div className="scanlines" />
      <div className="vignette" />
      <div className="glare" />

      {authReady && booting && (
        <div className="boot-screen">
          <div className="boot-line dim">СИСТЕМА ЛИЧНОГО ЖУРНАЛА v2.1</div>
          <div className="boot-line dim">{'─'.repeat(42)}</div>
          <div className="boot-line">ИНИЦИАЛИЗАЦИЯ ПАМЯТИ......... <span className="status-ok">ОК</span></div>
          <div className="boot-line">ЗАГРУЗКА КЛЮЧЕЙ ШИФРОВАНИЯ... <span className="status-ok">ОК</span></div>
          <div className="boot-line">МОНТИРОВАНИЕ РАЗДЕЛА......... <span className="status-ok">ОК</span></div>
          <div className="boot-line">ГОТОВО. <span className="blink">_</span></div>
        </div>
      )}

      {authReady && !booting && !isGuestAuthenticated && (
        <div className="gate-screen">
          <div className="modal-box gate-box">
            <div className="modal-title glow">[ ДОСТУП К ТЕРМИНАЛУ ]</div>
            <div className="modal-divider">{'─'.repeat(32)}</div>
            <div className="modal-field">
              <span className="field-label">ЛОГИН &gt;&nbsp;</span>
              <input
                ref={guestUserRef}
                className="crt-input"
                value={guestUser}
                onChange={e => setGuestUser(e.target.value)}
                onKeyDown={handleGuestLoginKey}
                placeholder="введите логин_"
                autoComplete="off"
                spellCheck={false}
              />
            </div>
            <div className="modal-field">
              <span className="field-label">ПАРОЛЬ &gt;&nbsp;</span>
              <input
                className="crt-input"
                type="password"
                value={guestPass}
                onChange={e => setGuestPass(e.target.value)}
                onKeyDown={handleGuestLoginKey}
                placeholder="введите пароль_"
                autoComplete="off"
              />
            </div>
            {guestError && <div className="login-error">!! ДОСТУП ЗАПРЕЩЁН</div>}
            <div className="modal-btns">
              <button className="crt-cmd" onClick={() => void handleGuestLogin()}>ВОЙТИ</button>
            </div>
          </div>
        </div>
      )}

      {authReady && isGuestAuthenticated && showLogin && (
        <div className="modal-overlay">
          <div className="modal-box">
            <div className="modal-title glow">[ АВТОРИЗАЦИЯ ]</div>
            <div className="modal-divider">{'─'.repeat(32)}</div>
            <div className="modal-field">
              <span className="field-label">ЛОГИН &gt;&nbsp;</span>
              <input
                ref={loginUserRef}
                autoFocus
                className="crt-input"
                value={loginUser}
                onChange={e => setLoginUser(e.target.value)}
                onKeyDown={handleLoginKey}
                placeholder="введите логин_"
                autoComplete="off"
                spellCheck={false}
              />
            </div>
            <div className="modal-field">
              <span className="field-label">ПАРОЛЬ &gt;&nbsp;</span>
              <input
                className="crt-input"
                type="password"
                value={loginPass}
                onChange={e => setLoginPass(e.target.value)}
                onKeyDown={handleLoginKey}
                placeholder="введите пароль_"
                autoComplete="off"
              />
            </div>
            {loginError && <div className="login-error">!! НЕВЕРНЫЕ УЧЁТНЫЕ ДАННЫЕ</div>}
            <div className="modal-btns">
              <button className="crt-cmd" onClick={() => void handleLogin()}>ВОЙТИ</button>
              <button className="crt-cmd" onClick={() => { setShowLogin(false); setLoginError(false) }}>
                ОТМЕНА
              </button>
            </div>
          </div>
        </div>
      )}

      {authReady && isGuestAuthenticated && deleteConfirm && (
        <div className="modal-overlay">
          <div className="modal-box">
            <div className="modal-title glow">[ ВНИМАНИЕ ]</div>
            <div className="modal-divider">{'─'.repeat(32)}</div>
            <div style={{ fontSize: 13, lineHeight: 1.7 }}>Удалить запись безвозвратно?</div>
            <div className="dim" style={{ fontSize: 11, marginTop: 2 }}>
              «{selectedEntry?.title}»
            </div>
            <div className="modal-btns" style={{ marginTop: 8 }}>
              <button className="crt-cmd" onClick={() => void handleDelete()}>УДАЛИТЬ</button>
              <button className="crt-cmd" onClick={() => setDeleteConfirm(false)}>ОТМЕНА</button>
            </div>
          </div>
        </div>
      )}

      {authReady && isGuestAuthenticated && expandedImage && (
        <div className="modal-overlay" onClick={() => setExpandedImage(null)}>
          <div className="modal-box image-modal-box" onClick={e => e.stopPropagation()}>
            <div className="modal-title glow">[ ПРОСМОТР ВЛОЖЕНИЯ ]</div>
            <div className="modal-divider">{'─'.repeat(32)}</div>
            <div className="attachment-preview-name dim">{expandedImage.name}</div>
            <img className="attachment-image-expanded" src={expandedImage.url} alt={expandedImage.name} />
            <div className="modal-btns">
              <button className="crt-cmd" onClick={() => setExpandedImage(null)}>ЗАКРЫТЬ</button>
            </div>
          </div>
        </div>
      )}

      {authReady && isGuestAuthenticated && (
        <div className="crt-screen">
          <header className="crt-header">
            <span className="glow">[ ЛИЧНЫЙ ДНЕВНИК v2.1 ]</span>
            <span className="crt-header-right">
              <span className="dim">ДАТА:</span>&nbsp;{nowDateStr()}
              &nbsp;&nbsp;
              <span className="dim">ВРЕМЯ:</span>&nbsp;{clock}
              &nbsp;&nbsp;
              <span className="auth-badge">
                {isAdmin
                  ? <span style={{ color: 'var(--green)', textShadow: '0 0 5px var(--green-glow)' }}>● АДМИНИСТРАТОР</span>
                  : <span className="dim">● ГОСТЬ</span>}
              </span>
              &nbsp;&nbsp;
              <span className="blink">█</span>
            </span>
          </header>

          <div className="crt-divider" aria-hidden>{'─'.repeat(120)}</div>

          <div className="crt-main">
            <aside className="crt-sidebar">
              <div className="section-label">// ТЕГИ</div>
              <div className="tag-filter-list">
                <button
                  className={`tag-filter-btn${activeTag === null ? ' active' : ''}`}
                  onClick={() => setActiveTag(null)}
                >
                  [все]
                </button>
                {allTags.map(tag => (
                  <button
                    key={tag}
                    className={`tag-filter-btn${activeTag === tag ? ' active' : ''}`}
                    onClick={() => setActiveTag(activeTag === tag ? null : tag)}
                  >
                    [{tag}]
                  </button>
                ))}
              </div>

              <div className="sidebar-spacer" />

              <div className="section-label">// ЗАПИСИ [{filteredEntries.length}]</div>
              <div className="entry-list">
                {[...filteredEntries].reverse().map(entry => (
                  <div
                    key={entry.id}
                    className={`entry-item${entry.id === selectedId ? ' active' : ''}`}
                    onClick={() => handleSelectEntry(entry.id)}
                  >
                    <span className="entry-arrow">{entry.id === selectedId ? '>' : ' '}</span>
                    <div className="entry-item-inner">
                      <span className="entry-date">{entry.date}&nbsp;{entry.time.slice(0, 5)}</span>
                      <span className="entry-title-short">{entry.title}</span>
                    </div>
                  </div>
                ))}
                {filteredEntries.length === 0 && (
                  <div className="dim" style={{ fontSize: 10, paddingLeft: 14, lineHeight: 1.6 }}>
                    нет записей с тегом<br />[{activeTag}]
                  </div>
                )}
              </div>
            </aside>

            <div className="crt-sep" />

            <main className="crt-content">
              {syncError && <div className="sync-error">SYNC ERR :: {syncError}</div>}

              {mode === 'view' && isLoadingEntries && (
                <div className="empty-state">
                  <span className="dim">синхронизация с базой...</span>
                </div>
              )}

              {mode === 'view' && !isLoadingEntries && !selectedEntry && (
                <div className="empty-state">
                  <div className="section-label">// ПУСТО</div>
                  <div className="dim">записей пока нет</div>
                </div>
              )}

              {mode === 'view' && selectedEntry && (
                <div className="entry-view">
                  <div className="section-label">// ПРОСМОТР ЗАПИСИ</div>
                  <div className="entry-meta">
                    <span><span className="dim">ДАТА:</span>&nbsp;{selectedEntry.date}</span>
                    <span><span className="dim">ВРЕМЯ:</span>&nbsp;{selectedEntry.time}</span>
                  </div>
                  {selectedEntry.tags.length > 0 && (
                    <div className="entry-tags-row">
                      {selectedEntry.tags.map(tag => (
                        <span key={tag} className="tag-chip">[{tag}]</span>
                      ))}
                    </div>
                  )}
                  <div className="entry-title-display glow">&gt;&nbsp;{selectedEntry.title}</div>
                  <div className="entry-body-display">
                    {typed}
                    {isTyping && <span className="blink">_</span>}
                  </div>
                  {selectedEntry.attachments.length > 0 && (
                    <div className="attachments-block">
                      <div className="section-label">// ВЛОЖЕНИЯ</div>
                      <div className="attachments-list">
                        {selectedEntry.attachments.map(attachment => (
                          <div
                            key={`${attachment.url}-${attachment.name}`}
                            className={`attachment-card attachment-card-view-${attachment.type}`}
                          >
                            {attachment.type === 'audio' && (
                              <div className="attachment-name dim">{attachment.name}</div>
                            )}
                            {attachment.type === 'image' ? (
                              <button
                                type="button"
                                className="attachment-image-button"
                                onClick={() => setExpandedImage(attachment)}
                              >
                                <img className="attachment-image" src={attachment.url} alt={attachment.name} />
                              </button>
                            ) : (
                              <audio className="attachment-audio" controls src={attachment.url} />
                            )}
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {mode === 'compose' && (
                <div className="compose-view">
                  <div className="section-label">// НОВАЯ ЗАПИСЬ {!isAdmin && '— ТРЕБУЕТСЯ АВТОРИЗАЦИЯ'}</div>
                  <div className="compose-fields-row">
                    <div className="compose-inline-field">
                      <span className="field-label">ДАТА &gt;&nbsp;</span>
                      <input
                        className="crt-input crt-input-short"
                        value={newDate}
                        onChange={e => setNewDate(e.target.value)}
                        placeholder="ГГГГ.ММ.ДД"
                      />
                    </div>
                    <div className="compose-inline-field">
                      <span className="field-label">ВРЕМЯ &gt;&nbsp;</span>
                      <input
                        className="crt-input crt-input-short"
                        value={newTime}
                        onChange={e => setNewTime(e.target.value)}
                        placeholder="ЧЧ:ММ"
                        style={{ width: 80 }}
                      />
                    </div>
                  </div>
                  <div className="compose-field">
                    <span className="field-label">ЗАГОЛОВОК &gt;&nbsp;</span>
                    <input
                      ref={titleRef}
                      className="crt-input"
                      value={newTitle}
                      onChange={e => setNewTitle(e.target.value)}
                      placeholder="без заголовка_"
                      maxLength={80}
                    />
                  </div>
                  <div className="compose-field" style={{ alignItems: 'flex-start', gap: 4 }}>
                    <span className="field-label" style={{ marginTop: 3 }}>ТЕГИ &gt;&nbsp;</span>
                    <div className="tags-input-wrap">
                      {newTags.map(tag => (
                        <span key={tag} className="tag-chip tag-chip-removable">
                          [{tag}]
                          <button
                            className="tag-remove"
                            onClick={() => setNewTags(prev => prev.filter(t => t !== tag))}
                          >
                            ×
                          </button>
                        </span>
                      ))}
                      <input
                        className="crt-input tags-text-input"
                        value={tagInput}
                        onChange={e => setTagInput(e.target.value)}
                        onKeyDown={handleTagInputKey}
                        placeholder="тег + Enter_"
                      />
                    </div>
                  </div>
                  <div className="compose-body-wrap">
                    <div className="field-label">ЗАПИСЬ &gt;</div>
                    <textarea
                      className="crt-textarea"
                      value={newBody}
                      onChange={e => setNewBody(e.target.value)}
                      placeholder="начните писать... (Ctrl+Enter — сохранить)"
                    />
                  </div>
                  <div className="compose-attachments">
                    <div className="field-label">ФАЙЛЫ &gt;</div>
                    <label className="upload-control">
                      <input
                        className="upload-input"
                        type="file"
                        accept="image/png,image/jpeg,image/webp,audio/mpeg"
                        multiple
                        onChange={handleAttachmentInput}
                      />
                      <span className="crt-cmd">ЗАГРУЗИТЬ ФАЙЛ</span>
                    </label>
                    <div className="compose-attachments-hint dim">jpg / png / webp / mp3, до 3 файлов</div>
                    {pendingAttachments.length > 0 && (
                      <div className="attachments-list attachments-list-compose">
                        {pendingAttachments.map(attachment => (
                          <div key={attachment.url} className={`attachment-card attachment-card-compose attachment-card-compose-${attachment.type}`}>
                            <div className="attachment-row-compose">
                            {attachment.type === 'image' ? (
                              <div className="attachment-media-compose">
                                <img className="attachment-image attachment-image-compose" src={attachment.url} alt={attachment.name} />
                              </div>
                            ) : (
                                <div className="attachment-audio-compose">
                                  <span className="attachment-audio-icon">MP3</span>
                                </div>
                              )}
                              <div className="attachment-name attachment-name-compose dim">{attachment.name}</div>
                              <button
                                className="tag-remove attachment-remove-compose"
                                onClick={() => handleRemovePendingAttachment(attachment.url)}
                              >
                                ×
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              )}
            </main>
          </div>

          <div className="crt-divider" aria-hidden>{'─'.repeat(120)}</div>

          <footer className="crt-footer">
            <span className="dim">CMD&gt;</span>
            {mode === 'view' && (
              <>
                {isAdmin ? (
                  <>
                    <button className="crt-cmd" onClick={handleNew}>НОВАЯ ЗАПИСЬ</button>
                    <span className="dim">│</span>
                    <button className="crt-cmd" onClick={() => setDeleteConfirm(true)} disabled={!selectedEntry}>
                      УДАЛИТЬ
                    </button>
                    <span className="dim">│</span>
                    <button className="crt-cmd" onClick={handleLogout} style={{ borderColor: 'rgba(0,122,32,0.3)', color: 'var(--green-dim)' }}>
                      ВЫЙТИ
                    </button>
                  </>
                ) : (
                  <button className="crt-cmd" onClick={() => setShowLogin(true)}>
                    ВОЙТИ КАК АДМИНИСТРАТОР
                  </button>
                )}
              </>
            )}
            {mode === 'compose' && (
              <>
                <button className="crt-cmd" onClick={() => void handleSave()} disabled={isSaving}>
                  {isSaving ? 'СОХРАНЕНИЕ...' : 'СОХРАНИТЬ'}
                </button>
                <span className="dim">│</span>
                <button className="crt-cmd" onClick={() => setMode('view')}>ОТМЕНА</button>
              </>
            )}
            <span className="footer-right dim">
              <span className="status-ok">■</span>&nbsp;{entries.length}&nbsp;зап.&nbsp;::&nbsp;sync ok
            </span>
          </footer>
        </div>
      )}
    </div>
  )
}
