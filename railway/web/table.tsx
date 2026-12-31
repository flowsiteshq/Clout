import { useEffect, useRef, useState } from 'react';
import { Camera, Clock3, ScanLine, ShieldCheck, X } from 'lucide-react';
import jsQR from 'jsqr';
import { clock, tableEnd, type RecordRow } from './catalog';

export function Price({ time, active }: { time: string; active: boolean }) {
  return (
    <div className="tableQuote" aria-live="polite">
      <div>
        <strong>$99</strong>
        <span>
          per table
          <br />2 hours
        </span>
      </div>
      <div>
        <Clock3 size={15} />
        {clock(time)} – {tableEnd(time)}
        {time === '22:00' ? ' (midnight)' : ''} · Houston
      </div>
      <p className="fine">
        NY Social reviews your request first. Pay Clout in My Night to confirm your table.{' '}
        {active
          ? 'Start checkout at least 31 minutes before arrival.'
          : 'Online payment is not yet available. You can send a request now. Your table is not guaranteed until you pay.'}
      </p>
    </div>
  );
}

export function offerState(r: RecordRow) {
  const p = r.offer;
  if (!p || r.state !== 'Accepted') return r.state === 'Sending' ? 'Unverified' : r.state;
  if (p.status === 'review') return 'Payment review';
  if (p.status === 'refunded') return 'Refunded';
  if (p.status === 'expired') return 'Checkout expired';
  if (p.status === 'processing' || r.stale) return 'Check status';
  if (p.end <= Date.now()) return p.paid ? 'Ended' : 'Expired';
  if (p.paid) return 'Confirmed';
  return !p.enabled ? 'Awaiting checkout' : p.test ? 'Test only' : 'Payment due';
}

export function TableStatus({
  r,
  host,
  pay,
  check,
  busy,
}: {
  r: RecordRow;
  host: boolean;
  pay: () => void;
  check: () => void;
  busy: boolean;
}) {
  const [checked, setChecked] = useState(false);
  const [view, setView] = useState(false);
  const [noPhoto, missing] = useState(false);
  const p = r.offer!;
  const active = r.state === 'Accepted' && !r.stale;
  const due = active && ['unpaid', 'open'].includes(p.status);
  const canStart = p.status === 'open' ? p.expiresAt > Date.now() : p.start > Date.now() + 31 * 60000;
  useEffect(() => {
    if (!view) return;
    const timer = setTimeout(() => setView(false), 30000);
    return () => clearTimeout(timer);
  }, [view]);
  return (
    <div className="bookingStatus">
      <b>
        {clock(r.time)} – {tableEnd(r.time)} · 2 hours · $99 {p.paid ? 'paid to Clout' : 'per table'}
      </b>
      {host && (
        <p className="fine">
          From {p.source === 'ny-social' ? 'NY Social' : 'Clout'} · {p.test ? 'Test · ' : ''}
          {p.status === 'unpaid' ? 'Unpaid' : p.status}
        </p>
      )}
      {due &&
        !host &&
        (p.enabled && canStart ? (
          <>
            <p className="fine">
              {p.status === 'open'
                ? 'Your payment link expires at ' +
                  new Date(p.expiresAt).toLocaleTimeString('en-US', {
                    hour: 'numeric',
                    minute: '2-digit',
                    timeZone: 'America/Chicago',
                  }) +
                  ' Houston time.'
                : 'Your host approved the request. Start checkout at least 31 minutes before arrival to secure your table.'}
            </p>
            <button className="btn gold full" disabled={busy} onClick={pay}>
              {p.test ? 'Test checkout' : p.status === 'open' ? 'Resume payment · $99' : 'Pay Clout · $99'}
            </button>
          </>
        ) : (
          <p className="fine">
            {!p.enabled
              ? 'Checkout is unavailable. Check back here to pay once it opens.'
              : 'This payment window has closed. Refresh for the latest status.'}
          </p>
        ))}
      {r.state === 'Pending' && !host && (
        <p className="fine">
          Awaiting the host. Return here to pay after approval. Your table is confirmed only after Clout
          receives payment.
        </p>
      )}
      {active && p.paid && !host && !r.checkedIn && p.end > Date.now() && (
        <p className="fine">Show your Clout pass under Profile and your photo ID at the door.</p>
      )}
      {active && host && p.paid && !r.checkedIn && !p.canCheckIn && (
        <p className="fine">Check-in opens one hour before arrival and ends with the seating.</p>
      )}
      {active && host && p.canCheckIn && !r.checkedIn && (
        <>
          <p className="fine">{p.memberId} · Compare the guest with their photo ID and check age.</p>
          {p.showPhoto && !noPhoto && (
            <button className="inline" onClick={() => setView(!view)}>
              {view ? 'Hide photo' : 'View check-in photo'}
            </button>
          )}
          {p.showPhoto && view && !noPhoto && (
            <img
              className="doorPhoto"
              alt="Guest check-in"
              src={'/api/pass/photo?booking=' + encodeURIComponent(r.id)}
              onError={() => missing(true)}
            />
          )}
          {(!p.showPhoto || noPhoto) && <p className="fine">Use the physical ID for this check.</p>}
          <label className="adult">
            <input type="checkbox" checked={checked} onChange={(e) => setChecked(e.target.checked)} />I
            checked the guest’s photo ID and age.
          </label>
          <button className="btn gold full" disabled={busy || !checked} onClick={check}>
            <ShieldCheck size={17} /> Check in
          </button>
        </>
      )}
    </div>
  );
}

export function PassScanner({ match }: { match: (value: string) => void }) {
  const [open, setOpen] = useState(false);
  const [error, setError] = useState('');
  const ref = useRef<HTMLVideoElement>(null);
  const latest = useRef(match);
  latest.current = match;
  useEffect(() => {
    if (!open) return;
    let media: MediaStream | undefined,
      disposed = false,
      next: number;
    const el = ref.current!;
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
    function scan() {
      if (disposed) return;
      if (el.readyState >= 2 && el.videoWidth) {
        canvas.width = 480;
        canvas.height = Math.floor((480 * el.videoHeight) / el.videoWidth);
        ctx.drawImage(el, 0, 0, canvas.width, canvas.height);
        const frame = ctx.getImageData(0, 0, canvas.width, canvas.height);
        const code = jsQR(frame.data, frame.width, frame.height)?.data;
        if (code && /^CL-[0-9A-F]{16}$/.test(code)) {
          latest.current(code);
          setOpen(false);
          return;
        }
      }
      next = window.setTimeout(scan, 180);
    }
    async function start() {
      try {
        media = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: 'environment' } },
          audio: false,
        });
        if (disposed) return media.getTracks().forEach((track) => track.stop());
        el.srcObject = media;
        await el.play();
        scan();
      } catch {
        if (!disposed) {
          setError('Camera unavailable. Enter the Clout ID in guest search.');
          setOpen(false);
        }
      }
    }
    const hide = () => {
      if (document.hidden) setOpen(false);
    };
    document.addEventListener('visibilitychange', hide);
    void start();
    return () => {
      disposed = true;
      clearTimeout(next);
      media?.getTracks().forEach((t) => t.stop());
      el.srcObject = null;
      document.removeEventListener('visibilitychange', hide);
    };
  }, [open]);
  return (
    <div className="doorReader">
      <button
        className="inline"
        onClick={() => {
          setError('');
          setOpen(!open);
        }}
      >
        {open ? <X /> : <ScanLine />}
        {open ? 'Close camera' : 'Scan Clout pass'}
      </button>
      {open && (
        <>
          <video muted ref={ref} autoPlay playsInline />
          <p className="fine">
            <Camera size={14} /> Center a guest pass in view. Check the matching booking and photo ID before
            admission.
          </p>
        </>
      )}
      {error && (
        <p role="alert" className="fine">
          {error}
        </p>
      )}
    </div>
  );
}
