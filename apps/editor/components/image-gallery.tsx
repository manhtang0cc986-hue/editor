'use client'

import { usePascalI18n } from '@pascal-app/core'
import { Camera, Download, Image as ImageIcon, Images, Search, Star, Upload, X } from 'lucide-react'
import { useParams } from 'next/navigation'
import { useEffect, useRef, useState } from 'react'
import {
  addGalleryImages,
  GALLERY_CHANGED,
  type GalleryImage,
  galleryLabel,
  listGalleryImages,
  toggleGalleryFavorite,
} from '@/lib/image-gallery'

const filters = [
  {
    key: 'all',
    icon: Images,
    label: /* i18n */ { id: 'editor.sidebar.panels.itemsPanel.all', message: 'All' },
  },
  {
    key: 'render',
    icon: ImageIcon,
    label: /* i18n */ { id: 'app.gallery.renders', message: 'Renders' },
  },
  {
    key: 'snapshot',
    icon: Camera,
    label: /* i18n */ { id: 'app.gallery.snapshots', message: 'Snapshots' },
  },
  {
    key: 'upload',
    icon: Upload,
    label: /* i18n */ { id: 'app.gallery.uploads', message: 'Uploads' },
  },
  {
    key: 'favorite',
    icon: Star,
    label: /* i18n */ { id: 'app.gallery.favorites', message: 'Favorites' },
  },
] as const
type Filter = (typeof filters)[number]['key']
type DisplayImage = GalleryImage & { url: string }

function matchesFilter(item: GalleryImage, filter: Filter) {
  return filter === 'all' || (filter === 'favorite' ? item.favorite : item.kind === filter)
}

export default function GalleryView() {
  const { id } = useParams<{ id: string }>()
  return <SceneGallery key={id} sceneId={id} />
}

function SceneGallery({ sceneId }: { sceneId: string }) {
  const i18n = usePascalI18n()
  const [images, setImages] = useState<DisplayImage[] | null>(null)
  const [filter, setFilter] = useState<Filter>('all')
  const [query, setQuery] = useState('')
  const [error, setError] = useState(false)
  const [preview, setPreview] = useState<string | null>(null)
  const dialog = useRef<HTMLDialogElement>(null)
  const upload = useRef<HTMLInputElement>(null)
  const items = images ?? []
  const selected = items.find((item) => item.id === preview)
  useEffect(() => {
    let revision = 0
    let urls: string[] = []
    async function refresh(event?: Event) {
      if (event instanceof CustomEvent && event.detail !== sceneId) return
      const current = ++revision
      try {
        const records = await listGalleryImages(sceneId)
        if (revision !== current) return
        const next = records.map((record) => ({ ...record, url: URL.createObjectURL(record.blob) }))
        urls.forEach((url) => {
          URL.revokeObjectURL(url)
        })
        urls = next.map((item) => item.url)
        setImages(next)
        setError(false)
      } catch {
        if (revision === current) setError(true)
      }
    }
    void refresh()
    window.addEventListener(GALLERY_CHANGED, refresh)
    window.addEventListener('focus', refresh)
    return () => {
      revision++
      urls.forEach((url) => {
        URL.revokeObjectURL(url)
      })
      window.removeEventListener(GALLERY_CHANGED, refresh)
      window.removeEventListener('focus', refresh)
    }
  }, [sceneId])

  function title(item: GalleryImage) {
    return item.kind === 'render'
      ? i18n._({
          id: 'app.gallery.renderTitle',
          message: 'Render #{batch} – v{version}',
          values: { batch: String(item.batch).padStart(2, '0'), version: item.variation ?? 1 },
        })
      : item.prompt
  }
  const dateFormat = new Intl.DateTimeFormat(i18n.getLocale(), { dateStyle: 'long' })
  const groups = new Map<string, DisplayImage[]>()
  const today = new Date().toDateString()
  const search = query.trim().toLowerCase()
  for (const item of items) {
    if (
      !matchesFilter(item, filter) ||
      ![title(item), item.prompt, item.model].some((text) => text.toLowerCase().includes(search))
    )
      continue
    const date = new Date(item.createdAt)
    const day =
      date.toDateString() === today
        ? i18n._({ id: 'app.gallery.today', message: 'Today' })
        : dateFormat.format(date)
    const group = groups.get(day)
    if (group) group.push(item)
    else groups.set(day, [item])
  }
  const favorite = i18n._({ id: 'app.gallery.favorite', message: 'Favorite' })
  const uploadLabel = i18n._({
    id: 'app.houseAgent.imageStudio.uploadRef',
    message: 'Upload image',
  })
  const searchLabel = i18n._({ id: 'app.gallery.search', message: 'Search images' })

  return (
    <section
      aria-label={i18n._(galleryLabel)}
      className="flex h-full min-h-0 flex-col overflow-hidden bg-white text-zinc-900"
    >
      <div className="flex flex-wrap items-center gap-2 border-b border-zinc-200 px-5 pb-4 pt-3">
        <div className="flex max-w-full flex-wrap items-center gap-0.5 rounded-lg border border-zinc-200 bg-zinc-50 p-1">
          {filters.map(({ key, icon: Icon, label }) => (
            <button
              key={key}
              type="button"
              aria-pressed={filter === key}
              onClick={() => setFilter(key)}
              className={`inline-flex h-8 items-center gap-1.5 rounded-md px-2.5 text-xs font-medium ${filter === key ? 'bg-white text-zinc-950 shadow-sm ring-1 ring-zinc-200' : 'text-zinc-600 hover:bg-zinc-100'}`}
            >
              <Icon size={13} />
              {i18n._(label)}
              <span className="rounded bg-zinc-200/65 px-1 font-mono text-[10px] tabular-nums">
                {items.filter((item) => matchesFilter(item, key)).length}
              </span>
            </button>
          ))}
        </div>
        <button
          type="button"
          onClick={() => upload.current?.click()}
          aria-label={uploadLabel}
          title={uploadLabel}
          className="grid size-8 place-items-center rounded-md border border-zinc-200 hover:bg-zinc-50"
        >
          <Upload size={14} />
        </button>
        <input
          ref={upload}
          type="file"
          hidden
          multiple
          accept="image/jpeg,image/png,image/webp"
          onChange={async (event) => {
            const files = Array.from(event.target.files ?? [])
            event.target.value = ''
            if (!files.length) return
            try {
              if (
                files.some((file) => !['image/jpeg', 'image/png', 'image/webp'].includes(file.type))
              )
                throw new Error('Unsupported image type')
              await addGalleryImages(
                sceneId,
                'upload',
                files.map((file) => ({
                  id: crypto.randomUUID(),
                  prompt: file.name,
                  model: '',
                  blob: file,
                })),
              )
              setFilter('upload')
              setQuery('')
            } catch {
              setError(true)
            }
          }}
        />
        <label className="ml-auto inline-flex h-8 min-w-0 max-w-full items-center gap-2 rounded-md border border-zinc-200 px-2.5 text-zinc-500 focus-within:border-zinc-400">
          <Search size={14} />
          <input
            aria-label={searchLabel}
            placeholder={searchLabel}
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            className="w-32 min-w-0 bg-transparent text-xs text-zinc-900 outline-none"
          />
        </label>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto p-5">
        {error && (
          <p role="alert" className="mb-3 text-sm text-red-700">
            {i18n._({
              id: 'app.gallery.error',
              message: 'Could not access the local image gallery.',
            })}
          </p>
        )}
        {Array.from(groups, ([day, group]) => (
          <section key={day} className="mb-7">
            <h2 className="mb-4 flex items-center gap-3 text-xs font-medium text-zinc-600">
              {day}
              <span className="h-px flex-1 bg-zinc-200" />
            </h2>
            <div
              className="grid gap-4"
              style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(min(100%, 244px), 1fr))' }}
            >
              {group.map((item) => (
                <article
                  key={item.id}
                  className="group relative max-w-80 overflow-hidden rounded-lg border border-zinc-200 bg-white"
                >
                  <button
                    type="button"
                    onClick={() => {
                      setPreview(item.id)
                      dialog.current?.showModal()
                    }}
                    className="block w-full text-left focus-visible:outline-offset-[-3px]"
                  >
                    <img
                      src={item.url}
                      alt=""
                      loading="lazy"
                      className="aspect-[8/5] w-full bg-zinc-100 object-cover"
                    />
                    <span className="absolute left-2.5 top-2.5 rounded-md bg-zinc-950/75 px-2 py-1 text-[9px] font-semibold uppercase leading-none text-white">
                      {i18n._(filters.find(({ key }) => key === item.kind)!.label)}
                    </span>
                    <span className="flex min-h-10 items-center justify-between gap-2 px-3">
                      <span className="truncate text-xs font-semibold">{title(item)}</span>
                      <span
                        className="max-w-[48%] truncate font-mono text-[10px] text-zinc-500"
                        title={item.model}
                      >
                        {item.model}
                      </span>
                    </span>
                  </button>
                  <button
                    type="button"
                    aria-label={favorite}
                    aria-pressed={item.favorite}
                    title={favorite}
                    onClick={() =>
                      void toggleGalleryFavorite(sceneId, item.id).catch(() => setError(true))
                    }
                    className={`absolute right-2 top-2 grid size-7 place-items-center rounded-md shadow-sm ${item.favorite ? 'bg-amber-50 text-amber-700' : 'bg-white/90 text-zinc-600 hover:text-amber-700'}`}
                  >
                    <Star size={14} fill={item.favorite ? 'currentColor' : 'none'} />
                  </button>
                </article>
              ))}
            </div>
          </section>
        ))}
        {groups.size === 0 && !error && (
          <div className="grid min-h-56 place-content-center justify-items-center gap-3 text-sm text-zinc-500">
            <Images size={26} strokeWidth={1.4} />
            {images === null
              ? i18n._({ id: 'editor.views.hostView.loading', message: 'Loading…' })
              : !items.length
                ? i18n._({ id: 'app.gallery.empty', message: 'Generated images will appear here.' })
                : i18n._({ id: 'app.gallery.noMatch', message: 'No matching images.' })}
          </div>
        )}
      </div>
      <dialog
        ref={dialog}
        onClose={() => setPreview(null)}
        aria-label={selected ? title(selected) : i18n._(galleryLabel)}
        className="fixed inset-0 m-auto w-fit max-w-[92vw] overflow-hidden rounded-lg border border-zinc-200 bg-white text-zinc-900 shadow-xl backdrop:bg-black/65"
      >
        {selected && (
          <>
            <div className="flex items-center gap-3 px-4 py-2">
              <h2 className="min-w-0 flex-1 truncate text-sm font-semibold">{title(selected)}</h2>
              <a
                href={selected.url}
                download={
                  selected.kind === 'upload'
                    ? selected.prompt
                    : `${title(selected)}.${selected.blob.type.split('/')[1] || 'png'}`
                }
                title={i18n._({ id: 'app.houseAgent.imageStudio.download', message: 'Download' })}
                aria-label={i18n._({
                  id: 'app.houseAgent.imageStudio.download',
                  message: 'Download',
                })}
                className="p-2"
              >
                <Download size={16} />
              </a>
              <button
                type="button"
                onClick={() => dialog.current?.close()}
                aria-label={i18n._({ id: 'editor.panels.panelWrapper.close', message: 'Close' })}
                className="p-2"
              >
                <X size={16} />
              </button>
            </div>
            <img
              alt={selected.prompt}
              src={selected.url}
              className="max-h-[75dvh] max-w-full object-contain"
            />
            <p className="max-h-20 max-w-prose overflow-auto px-4 py-3 text-xs text-zinc-600">
              {selected.model && <strong>{selected.model} · </strong>}
              {selected.prompt}
            </p>
          </>
        )}
      </dialog>
    </section>
  )
}
