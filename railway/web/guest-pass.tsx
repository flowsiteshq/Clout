import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Camera, Check, Crown, IdCard, LockKeyhole, Trash2 } from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import { nowInHouston, type Night } from './catalog';
import './guest-pass.css';

type Props = {
  user: Night;
  onSaved: () => Promise<void>;
  onContinue?: () => void;
};

// Capture the centered square shown in the live preview. Only the new JPEG leaves the browser.
function takePhoto(video: HTMLVideoElement) {
  const { videoWidth: w, videoHeight: h } = video;
  const side = Math.min(w, h);
  if (!side || video.readyState < 2) throw new Error('Wait for a clear preview and try again.');
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 400;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('This browser cannot capture a photo. Choose ID at the door.');
  context.drawImage(video, (w - side) / 2, (h - side) / 2, side, side, 0, 0, 400, 400);
  const image = canvas.toDataURL('image/jpeg', 0.83);
  if (!image.startsWith('data:image/jpeg;base64,') || atob(image.split(',')[1]).length > 155_000)
    throw new Error('Try taking the photo again against a plain background.');
  return image;
}

function Selfie({
  captured,
  cancel,
  failed,
}: {
  captured: (photo: string) => void;
  cancel: () => void;
  failed: (error: string) => void;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const [ready, setReady] = useState(false);
  const [warning, setWarning] = useState('');
  // Run one camera request per mount, including when permission is slow to arrive.
  const closeCamera = useRef(failed);
  useEffect(() => {
    const el = video.current!;
    el.closest('.gp-camera')?.scrollIntoView({ block: 'center' });
    let disposed = false;
    let stream: MediaStream | undefined;
    function stop() {
      disposed = true;
      stream?.getTracks().forEach((track) => track.stop());
      el.srcObject = null;
    }
    function hidden() {
      if (document.hidden && !disposed) {
        stop();
        closeCamera.current('Camera paused. Reopen it when you are ready.');
      }
    }
    async function start() {
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: 'user' }, width: { ideal: 720 }, height: { ideal: 720 } },
          audio: false,
        });
        if (disposed) return stop();
        stream.getVideoTracks()[0].onended = () => {
          if (!disposed) closeCamera.current('Camera disconnected. Reopen it or choose ID at the door.');
        };
        el.srcObject = stream;
        await el.play();
      } catch {
        if (!disposed)
          closeCamera.current(
            'Camera unavailable. Allow camera access in your browser or choose ID at the door.',
          );
      }
    }
    document.addEventListener('visibilitychange', hidden);
    void start();
    return () => {
      document.removeEventListener('visibilitychange', hidden);
      stop();
    };
  }, []);
  return (
    <div className="gp-camera">
      <div className="gp-frame">
        <video
          ref={video}
          autoPlay
          muted
          playsInline
          aria-label="Selfie preview"
          onPlaying={() => setReady(true)}
        />
      </div>
      <small role="status">
        {warning || (ready ? 'Center your face inside the oval.' : 'Waiting for camera access…')}
      </small>
      <div className="gp-actions">
        <button
          type="button"
          className="btn gold"
          disabled={!ready}
          onClick={() => {
            try {
              captured(takePhoto(video.current!));
            } catch (e) {
              setWarning((e as Error).message);
            }
          }}
        >
          <Camera /> Take photo
        </button>
        <button type="button" className="inline" onClick={cancel}>
          Cancel
        </button>
      </div>
    </div>
  );
}

export function GuestPass({ user, onSaved, onContinue }: Props) {
  const pass = user.pass;
  const [manual, setManual] = useState(!!pass?.manual && !pass?.photoUpdated);
  const [photo, setPhoto] = useState('');
  const [consent, setConsent] = useState(false);
  const [open, setOpen] = useState(false);
  const [replacing, setReplacing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  const [unavailable, setUnavailable] = useState(0);
  const existing = pass?.photoUpdated ? '/api/pass/photo?v=' + pass.photoUpdated : '';
  const src = photo || existing;
  const { date } = nowInHouston();
  const cutoff = Number(date.slice(0, 4)) - 21 + (date.endsWith('-02-29') ? '-02-28' : date.slice(4));
  const consentNeeded = !manual && (!existing || replacing || !!photo);

  function resetPhoto(manual: boolean) {
    setOpen(false);
    setConsent(false);
    setPhoto('');
    setManual(manual);
    setReplacing(false);
    setSaved(false);
    setError('');
  }

  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy || open) return;
    const data = new FormData(e.currentTarget);
    const read = (key: string) => String(data.get(key) || '').trim();
    const name = read('name'),
      phone = read('phone'),
      birthDate = read('birthDate');
    setSaved(false);
    if (!name) return setError('Enter your name as it appears on your ID.');
    if (phone.replace(/\D/g, '').length < 7 || !/^[0-9() +.\-]+$/.test(phone))
      return setError('Check your mobile number. Include at least seven digits.');
    if (!birthDate || birthDate > cutoff) return setError('You must be 21 or older.');
    if (!manual && (!src || (photo && !consent))) return setError('Take a photo or choose ID at the door.');
    setBusy(true);
    setError('');
    try {
      const response = await fetch('/api/pass', {
        method: 'POST',
        headers: { 'X-Clout': 'night', 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name,
          phone,
          birthDate,
          preference: read('preference'),
          manual,
          consent: !!photo && consent,
          ...(photo ? { photo } : {}),
        }),
      });
      if (!response.ok) {
        const data = await response.json().catch(() => null);
        return setError(data?.error || 'Could not save your pass. Please try again.');
      }
      try {
        await onSaved();
      } catch {
        return setError('Your pass was saved. Reopen your profile to see the changes.');
      }
      resetPhoto(manual);
      setSaved(true);
      onContinue?.();
    } catch {
      setError('Could not reach Clout. Check your connection and try again.');
    } finally {
      setBusy(false);
    }
  }

  if (!user.registered) return null;
  return (
    <form
      className="guest-pass"
      aria-label="Clout guest pass"
      onSubmit={save}
      onChange={() => {
        setSaved(false);
        setError('');
      }}
    >
      <div className="gp-ticket">
        <div>
          <div className="gp-mark">
            <Crown size={19} /> Clout
          </div>
          <h3>{pass?.memberId ? user.name : 'Your guest pass'}</h3>
          <small>{user.email}</small>
        </div>
        {pass?.memberId && (
          <QRCodeSVG
            title="Clout member ID for check-in"
            value={pass.memberId}
            size={116}
            marginSize={4}
            level="M"
          />
        )}
        {pass?.memberId && <strong>{pass.memberId}</strong>}
      </div>
      <p className="fine">
        {pass?.memberId
          ? 'Show this code to your host at check-in. Bring your government-issued photo ID.'
          : 'Set up once for NY Social and other Clout venues. Bring your photo ID for age verification.'}
      </p>
      <fieldset disabled={busy}>
        <label>
          Full legal name
          <input name="name" autoComplete="name" defaultValue={user.name} maxLength={90} required />
        </label>
        <div className="pair">
          <label>
            Mobile number
            <input
              type="tel"
              name="phone"
              autoComplete="tel"
              defaultValue={pass?.phone || ''}
              maxLength={24}
              required
            />
          </label>
          <label>
            Date of birth · 21+
            <input
              type="date"
              name="birthDate"
              autoComplete="bday"
              defaultValue={pass?.birthDate || ''}
              min="1900-01-01"
              max={cutoff}
              required
            />
          </label>
        </div>
        <label>
          Preferences (optional)
          <input
            name="preference"
            autoComplete="off"
            defaultValue={pass?.preference || ''}
            placeholder="Quiet booth, favorite drink…"
            maxLength={160}
          />
        </label>
        <fieldset className="gp-check">
          <legend>Check-in method</legend>
          <div className="gp-options">
            <button type="button" aria-pressed={!manual} onClick={() => manual && resetPhoto(false)}>
              <Camera size={17} /> Selfie
            </button>
            <button type="button" aria-pressed={manual} onClick={() => !manual && resetPhoto(true)}>
              <IdCard size={17} /> ID at the door
            </button>
          </div>
          {manual ? (
            <p className="fine">
              {existing ? 'Saving will delete your saved selfie. ' : ''}Show your photo ID to the host. No
              photo upload is needed.
            </p>
          ) : (
            <>
              {!open && src && (
                <div className="gp-preview">
                  {photo || unavailable !== pass?.photoUpdated ? (
                    <img
                      src={src}
                      alt={photo ? 'New selfie preview' : 'Saved check-in photo'}
                      onError={() => {
                        if (pass && !photo) setUnavailable(pass.photoUpdated);
                      }}
                    />
                  ) : (
                    <small>Photo unavailable</small>
                  )}
                  <div>
                    <strong>{photo ? 'Photo ready to save' : 'Your check-in photo'}</strong>
                    <div className="gp-actions">
                      {!replacing && !photo && (
                        <button
                          className="inline"
                          type="button"
                          onClick={() => {
                            setReplacing(true);
                            setSaved(false);
                          }}
                        >
                          Retake
                        </button>
                      )}
                      <button className="inline" type="button" onClick={() => resetPhoto(true)}>
                        <Trash2 size={15} /> Remove photo
                      </button>
                    </div>
                  </div>
                </div>
              )}
              <div className="gp-privacy">
                <LockKeyhole size={16} />
                <small>
                  Only you and authorized check-in staff can view your photo. Clout encrypts it at rest and
                  deletes it after 12 months or when you save the ID option. No facial recognition or
                  biometric verification.
                </small>
              </div>
              {consentNeeded && (
                <label className="adult">
                  <input
                    name="consent"
                    type="checkbox"
                    checked={consent}
                    required={!existing || !!photo}
                    onChange={(e) => {
                      setConsent(e.target.checked);
                      if (!e.target.checked) setOpen(false);
                    }}
                  />
                  I agree to Clout storing my selfie for check-in.
                </label>
              )}
              {open ? (
                <Selfie
                  captured={(image) => {
                    setPhoto(image);
                    setOpen(false);
                    setError('');
                  }}
                  cancel={() => setOpen(false)}
                  failed={(message) => {
                    setOpen(false);
                    setError(message);
                  }}
                />
              ) : (
                consentNeeded && (
                  <div className="gp-actions">
                    <button
                      type="button"
                      className="btn outline"
                      disabled={!consent}
                      onClick={() => {
                        setOpen(true);
                        setSaved(false);
                        setError('');
                      }}
                    >
                      <Camera /> {photo ? 'Retake photo' : 'Open camera'}
                    </button>
                    {existing && (
                      <button type="button" className="inline" onClick={() => resetPhoto(false)}>
                        Keep original
                      </button>
                    )}
                  </div>
                )
              )}
            </>
          )}
        </fieldset>
        {error && (
          <p role="alert" className="fine warning">
            {error}
          </p>
        )}
        {saved && (
          <p role="status" className="fine arrived">
            <Check size={16} /> Guest pass saved
          </p>
        )}
        <button className="btn gold full" type="submit" disabled={open || busy}>
          {busy ? 'Saving…' : onContinue ? 'Save and continue' : 'Save guest pass'}
        </button>
      </fieldset>
    </form>
  );
}
