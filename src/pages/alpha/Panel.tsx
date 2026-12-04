import type { ReactNode } from 'react'

// The box the invite panel shows from the click on "Send" onward.
export function Panel({
  tone,
  title,
  children
}: {
  tone: 'neutral' | 'good' | 'warn' | 'bad'
  title: string
  children: ReactNode
}) {
  const border = {
    neutral: 'border-gray-200 bg-white',
    good: 'border-green-200 bg-green-50',
    warn: 'border-amber-300 bg-amber-50',
    bad: 'border-red-200 bg-red-50'
  }[tone]
  return (
    <section className={`mt-6 rounded-2xl border p-6 text-sm text-gray-700 ${border}`} aria-label="This run">
      <h2 className="font-semibold text-gray-900">{title}</h2>
      <div className="mt-1 space-y-2">{children}</div>
    </section>
  )
}

export function LookAgainButton({ onClick }: { onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="mt-2 rounded-lg border border-gray-300 bg-white px-4 py-2 text-sm text-gray-700 hover:bg-gray-50"
    >
      Look again
    </button>
  )
}
