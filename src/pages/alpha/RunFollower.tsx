import { useEffect, useRef, useState } from 'react'
import { failureOf, getInviteRun } from '../../lib/api'
import { POLL_MS, formatTime, onAnswer, onFailure, type FollowEnd, type FollowStep, type Following } from '../../lib/alpha'
import { Panel } from './Panel'

// Follows one run, by the runId this console started it with: one request at
// a time, the next only after the last has answered or been given up on.
export default function RunFollower({
  initial,
  mayNotHaveStarted,
  onEnd
}: {
  initial: Following
  mayNotHaveStarted: boolean
  onEnd: (end: FollowEnd) => void
}) {
  const [follow, setFollow] = useState(initial)
  const onEndRef = useRef(onEnd)
  useEffect(() => {
    onEndRef.current = onEnd
  })

  useEffect(() => {
    // Stopping (leaving the page, or a re-run of this effect) aborts the
    // request in flight, so its answer is never acted on.
    const stop = new AbortController()
    let current = initial
    let timer: ReturnType<typeof setTimeout> | undefined

    async function ask() {
      let step: FollowStep
      try {
        const answer = await getInviteRun(current.runId, stop.signal)
        if (stop.signal.aborted) return
        step = onAnswer(current, answer, Date.now())
      } catch (error) {
        if (stop.signal.aborted) return
        step = onFailure(current, failureOf(error), Date.now())
      }
      if ('end' in step) {
        onEndRef.current(step.end)
        return
      }
      current = step.follow
      setFollow(current)
      timer = setTimeout(ask, POLL_MS)
    }

    ask()
    return () => {
      stop.abort()
      clearTimeout(timer)
    }
  }, [initial])

  const going = follow.latest
  return (
    <Panel tone="neutral" title="Following this run">
      {mayNotHaveStarted && !follow.seenSign && (
        <p>
          The admin API didn&apos;t hear back from the invite function, so this
          run may not have started. Following it will tell.
        </p>
      )}
      <p role="status">
        {going
          ? `Going: started ${formatTime(going.startedAt)}, inviting up to ${going.count}.`
          : 'Waiting for the run to start…'}
      </p>
      {follow.errorsSince !== null && <p>Can&apos;t get the run&apos;s status right now. Still trying.</p>}
    </Panel>
  )
}
