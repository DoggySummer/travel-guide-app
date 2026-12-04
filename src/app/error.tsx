'use client'

import { useEffect } from 'react'

const CHUNK_ERROR = /ChunkLoadError|Loading chunk|Failed to fetch dynamically imported module|Importing a module script failed/i
const RELOAD_KEY = 'chunk-error-reloaded'

function describe(error: unknown): { name: string; message: string; digest?: string; stack?: string } {
  if (error instanceof Error) {
    const digest = (error as Error & { digest?: string }).digest
    return { name: error.name, message: error.message, digest, stack: error.stack }
  }
  return { name: typeof error, message: String(error) }
}

/**
 * 화면을 그리다 예외가 나면 Next 기본 "This page couldn't load" 대신 이 화면을 보여준다.
 * 모바일에서는 콘솔을 볼 수 없으므로 에러 내용을 화면에 그대로 출력한다.
 */
export default function ErrorPage({ error, retry }: { error: unknown; retry: () => void }) {
  const info = describe(error)
  const isChunkError = CHUNK_ERROR.test(`${info.name} ${info.message}`)

  useEffect(() => {
    console.error(error)
    // 재배포 직후 예전 페이지가 사라진 JS 조각을 불러오다 실패한 경우 → 한 번만 자동 새로고침
    if (!isChunkError) return
    try {
      if (sessionStorage.getItem(RELOAD_KEY)) return
      sessionStorage.setItem(RELOAD_KEY, '1')
    } catch {
      return
    }
    window.location.reload()
  }, [error, isChunkError])

  const detail = [
    `${info.name}: ${info.message}`,
    info.digest ? `digest: ${info.digest}` : null,
    info.stack ? `\n${info.stack.split('\n').slice(0, 8).join('\n')}` : null,
  ]
    .filter(Boolean)
    .join('\n')

  return (
    <main className="px-4 py-6">
      <h1 className="text-date font-bold tracking-title text-ink">화면을 그리다 문제가 생겼어요</h1>
      <p className="mt-2 text-content text-body">아래 내용을 캡처해서 알려주세요.</p>
      <pre className="mt-4 overflow-x-auto whitespace-pre-wrap break-all rounded-card border border-hairline bg-surface p-3 text-label text-body">
        {detail}
      </pre>
      <div className="mt-4 flex gap-2">
        <button
          type="button"
          onClick={() => retry()}
          className="min-h-11 rounded-card bg-ink px-4 text-content font-semibold text-canvas"
        >
          다시 시도
        </button>
        <button
          type="button"
          onClick={() => window.location.reload()}
          className="min-h-11 rounded-card border border-hairline bg-surface px-4 text-content font-semibold text-body"
        >
          새로고침
        </button>
      </div>
    </main>
  )
}
