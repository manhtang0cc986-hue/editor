export const GALLERY_VIEW_ID = 'app:gallery'
export const GALLERY_CHANGED = 'pascal:image-gallery-changed'
export const galleryLabel = /* i18n */ { id: 'app.gallery.title', message: 'Gallery' }

export type GalleryImage = {
  id: string
  sceneId: string
  kind: 'render' | 'snapshot' | 'upload'
  createdAt: number
  batch?: number
  variation?: number
  prompt: string
  model: string
  favorite: boolean
  blob: Blob
}

type NewImage = Pick<GalleryImage, 'id' | 'prompt' | 'model' | 'blob' | 'variation'>

function openGallery(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('pascal-image-gallery', 1)
    request.onupgradeneeded = () => {
      request.result
        .createObjectStore('images', { keyPath: 'id' })
        .createIndex('sceneId', 'sceneId')
      request.result.createObjectStore('batches')
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

export async function listGalleryImages(sceneId: string): Promise<GalleryImage[]> {
  const db = await openGallery()
  try {
    return await new Promise<GalleryImage[]>((resolve, reject) => {
      const request = db
        .transaction('images')
        .objectStore('images')
        .index('sceneId')
        .getAll(sceneId)
      request.onsuccess = () =>
        resolve(
          (request.result as GalleryImage[]).sort(
            (a, b) => b.createdAt - a.createdAt || (b.variation ?? 0) - (a.variation ?? 0),
          ),
        )
      request.onerror = () => reject(request.error)
    })
  } finally {
    db.close()
  }
}

async function writeGallery(sceneId: string, write: (tx: IDBTransaction) => void) {
  const db = await openGallery()
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(['images', 'batches'], 'readwrite')
      tx.oncomplete = () => resolve()
      tx.onabort = () => reject(tx.error ?? new Error('Gallery transaction aborted'))
      write(tx)
    })
    window.dispatchEvent(new CustomEvent(GALLERY_CHANGED, { detail: sceneId }))
  } finally {
    db.close()
  }
}

export async function addGalleryImages(
  sceneId: string,
  kind: GalleryImage['kind'],
  images: NewImage[],
) {
  if (!images.length) return
  const createdAt = Date.now()
  await writeGallery(sceneId, (tx) => {
    const insert = (batch?: number) => {
      for (const image of images) {
        tx.objectStore('images').add({ ...image, sceneId, kind, createdAt, favorite: false, batch })
      }
    }
    if (kind !== 'render') return insert()
    const batches = tx.objectStore('batches')
    const request = batches.get(sceneId)
    request.onsuccess = () => {
      const batch = (request.result ?? 0) + 1
      batches.put(batch, sceneId)
      insert(batch)
    }
  })
}

export async function toggleGalleryFavorite(sceneId: string, id: string) {
  await writeGallery(sceneId, (tx) => {
    const images = tx.objectStore('images')
    const request = images.get(id)
    request.onsuccess = () => {
      const item = request.result as GalleryImage | undefined
      if (item?.sceneId === sceneId) images.put({ ...item, favorite: !item.favorite })
    }
  })
}
