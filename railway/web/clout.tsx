'use client';
import { GuestPass } from './guest-pass';
import { Price, TableStatus, PassScanner, offerState } from './table';
import { lateTable, nyeDate, tableStart } from './catalog';
import { QRCodeSVG } from 'qrcode.react';
import { useEffect, useState, useRef, type ReactNode } from 'react';
import {
  MapPin,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  UserRound,
  CalendarDays,
  CalendarHeart,
  Heart,
  Menu,
  X,
  Search,
  Compass,
  Check,
  Crown,
  Clock3,
  Star,
  Plus,
  Minus,
  CheckCircle2,
  LogOut,
  Orbit,
} from 'lucide-react';
import {
  tables,
  seating,
  venues,
  events,
  talent,
  choices,
  categories,
  roles,
  plans,
  districts,
  dayLabel,
  eventDate,
  clock,
  nowInHouston,
  addDate,
  guests,
  nameOf,
  type Night,
  type Venue,
  type Inquiry,
  type RecordRow,
} from './catalog';
const lounge = 'https://nysocial-houston-production.up.railway.app/lounge?go=clout';
const sections = ['Discover', 'Venues', 'Events', 'Talent', 'Membership'];
const slides = [
  {
    photo: 'after-dark',
    label: 'Houston after dark',
    head: 'Make the night',
    accent: 'yours.',
    copy: 'Discover Houston’s finest venues, exclusive events and the people who make the night.',
    cta: 'Explore venues',
    tab: 'Venues',
  },
  {
    photo: 'social',
    label: 'Dinner & drinks',
    head: 'A table for',
    accent: 'your people.',
    copy: 'From intimate steak dinners to a birthday booth, find a room that fits the occasion.',
    cta: 'Explore dining',
    tab: 'Venues',
  },
  {
    photo: 'dj',
    label: 'The event calendar',
    head: 'Find your',
    accent: 'rhythm.',
    copy: 'Follow the sound of Houston, from a live jazz set to a late night on the dance floor.',
    cta: 'Explore events',
    tab: 'Events',
  },
];
const src = (id: string) => '/photos/' + id + '.webp';
const media = (id: string) => choices.find((x) => x.id === id);
const isVenue = (id: string) => venues.some((v) => v.id === id);
const typeOf = (id: string): Inquiry['kind'] =>
  isVenue(id)
    ? 'Venue'
    : events.some((e) => e.id === id)
      ? 'Event'
      : talent.some((t) => t.id === id)
        ? 'Talent'
        : plans.some((p) => p.id === id)
          ? 'Membership'
          : 'Application';
function readInvitation() {
  try {
    const incoming = new URLSearchParams(location.search).get('ref');
    if (incoming && /^[a-zA-Z0-9]{12}$/.test(incoming)) return incoming.toUpperCase();
    const value = JSON.parse(sessionStorage.getItem('clout-invite') || 'null');
    return value?.expires > Date.now() ? value.code : '';
  } catch {
    return '';
  }
}
function rememberInvitation(code: string) {
  try {
    if (code) sessionStorage.setItem('clout-invite', JSON.stringify({ code, expires: Date.now() + 3600000 }));
    else sessionStorage.removeItem('clout-invite');
  } catch {}
}
function Mark() {
  return (
    <svg width="39" height="37" viewBox="0 0 44 38" aria-hidden="true">
      <path d="M2 8.2 15.6 18 22 3l6.4 15L42 8.2 36.5 29H7.4zm7.5 24H35l-.7 2.8H10.2z" fill="currentColor" />
      <path fill="#100e12" d="m22 15 3.6 7-3.6 5.2-3.6-5.2z" />
    </svg>
  );
}
function Wordmark() {
  return (
    <span className="brand">
      <Mark />
      CLOUT
    </span>
  );
}
function Pop({ close, children, label }: { close: () => void; children: ReactNode; label: string }) {
  const r = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = r.current!;
    el.showModal();
    const old = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      el.close();
      document.body.style.overflow = old;
    };
  }, []);
  return (
    <dialog
      ref={r}
      aria-label={label}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      onClick={(e) => {
        if (e.target === r.current) close();
      }}
    >
      <div className="inside">
        <button className="close icon glass" aria-label="Close" onClick={close}>
          <X />
        </button>
        {children}
      </div>
    </dialog>
  );
}
export default function Clout() {
  const [tab, setTab] = useState('Discover'),
    [slide, setSlide] = useState(0),
    [hood, setHood] = useState(districts[0]),
    [cat, setCat] = useState(categories[0]),
    [query, setQuery] = useState('');
  const [pop, setPop] = useState(''),
    [selected, pick] = useState('ny-social'),
    [account, setAccount] = useState('Requests'),
    [menu, setMenu] = useState(false),
    [place, setPlace] = useState(false);
  const [user, setUser] = useState<Night | null>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [notice, note] = useState(''),
    [code, setCode] = useState(''),
    [tier, setTier] = useState(1);
  const [queue, setQueue] = useState('All requests'),
    [status, setStatus] = useState('All statuses');
  const [ready, mount] = useState(false),
    [job, setJob] = useState(roles[0]),
    [requestId, setRequestId] = useState(''),
    [date, setDate] = useState(''),
    [time, setTime] = useState(''),
    [count, setCount] = useState(2),
    [revoke, setRevoke] = useState('');
  const [table, setTable] = useState(''),
    [accountMode, setAccountMode] = useState('login');
  const inflight = useRef<Promise<void> | null>(null);
  const [referral, setReferral] = useState<string>(readInvitation);
  const resume = useRef(false);
  const [source, setSource] = useState('clout');
  const [unavailable, blocked] = useState<string[]>([]);
  const late = lateTable(selected, date, time);
  const special = selected === 'ny-social' && date === nyeDate;
  const needsPass = late && !user?.pass?.complete;
  const [findGuest, setFindGuest] = useState('');
  const inviteLink = user?.referral ? location.origin + '/?ref=' + user.referral.code + '#ny-social' : '';
  const placeEl = useRef<HTMLDivElement>(null);
  const hero = slides[slide],
    venue = venues.find((v) => v.id === selected),
    party = events.find((e) => e.id === selected),
    person = talent.find((t) => t.id === selected);
  const activeKind = typeOf(selected),
    listing = media(selected);
  const now = nowInHouston();
  function refresh() {
    if (!inflight.current) inflight.current = loadNight().finally(() => (inflight.current = null));
    return inflight.current;
  }
  async function loadNight() {
    const r = await fetch('/api/night', { cache: 'no-store' });
    const data = (await r.json()) as Night & { error?: string };
    if (!r.ok) throw new Error(data.error || 'Unable to load your plans.');
    setUser(data as Night);
  }
  function show(kind: string) {
    setError('');
    setRevoke('');
    setMenu(false);
    setPlace(false);
    setPop(kind);
  }
  function close() {
    resume.current = false;
    if (location.pathname === '/tables') history.replaceState(null, '', '/');
    if (pop === 'Search') setQuery('');
    show('');
    if (!sections.some((t) => '#' + t.toLowerCase() === location.hash))
      history.replaceState(null, '', location.pathname);
  }
  function sign(mode = 'login') {
    setAccountMode(mode);
    show('Account');
  }
  function launchHost() {
    if (user?.host) mine('Host desk');
    else location.assign('/auth/host');
  }
  function mine(view = 'Requests') {
    setAccount(view);
    show('My Night');
    refresh().catch((e) => setError(e.message));
  }
  function navigate(t: string, category = categories[0], area = districts[0], push = true) {
    if (push) close();
    else show('');
    setQuery('');
    setCat(category);
    setHood(area);
    setTab(t);
    if (push) history.pushState(null, '', t === 'Discover' ? location.pathname : '#' + t.toLowerCase());
    window.scrollTo(0, 0);
  }
  useEffect(() => {
    mount(true);
    if (new URLSearchParams(location.search).has('ref')) rememberInvitation(referral);
    function address() {
      const hash = location.hash.slice(1).toLowerCase();
      const next = sections.find((k) => k.toLowerCase() === hash);
      navigate(next || 'Discover', undefined, undefined, false);
      const seat = new URLSearchParams(location.search).get('table') || '';
      if (location.pathname === '/tables' && !hash) {
        const data = new URLSearchParams(location.search);
        const chosen = data.get('date') || '';
        const day =
          /^\d{4}-\d{2}-\d{2}$/.test(chosen) &&
          chosen >= now.date &&
          chosen <= addDate(now.date, 90) &&
          Number.isFinite(Date.parse(chosen)) &&
          addDate(chosen, 0) === chosen
            ? chosen
            : '';
        const size = Number(data.get('party'));
        bookLate(
          tables.includes(seat) ? seat : '',
          day,
          data.get('time') || '',
          Number.isInteger(size) && size >= 1 && size <= 12 ? size : 2,
          data.get('source') === 'ny-social' ? 'ny-social' : 'clout',
        );
      } else if (hash === 'ny-social' && tables.includes(seat)) {
        history.replaceState(null, '', '/#ny-social');
        book('ny-social', seat);
      } else if (hash === 'night') mine();
      else if (hash === 'profile') mine('Profile');
      else if (hash === 'ops') mine('Host desk');
      else if (hash === 'login' || hash === 'register') sign(hash);
      else if (hash === 'partner') join('Venue');
      else if (hash === 'join') {
        join(roles[0]);
      } else if (choices.some((x) => x.id === hash)) {
        pick(hash);
        show('Details');
      }
    }
    address();
    refresh().catch((e) => setError(e.message));
    const outside = (e: MouseEvent) => {
      if (!placeEl.current?.contains(e.target as Node)) setPlace(false);
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setMenu(false);
        setPlace(false);
      }
    };
    window.addEventListener('popstate', address);
    document.addEventListener('click', outside);
    document.addEventListener('keydown', esc);
    return () => {
      window.removeEventListener('popstate', address);
      document.removeEventListener('click', outside);
      document.removeEventListener('keydown', esc);
    };
  }, []);
  useEffect(() => {
    blocked([]);
    if (pop !== 'Request' || !time || !date || selected !== 'ny-social' || special) return;
    const controller = new AbortController();
    fetch('/api/tables?' + new URLSearchParams({ date, time }), {
      signal: controller.signal,
      cache: 'no-store',
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((v) => {
        if (!controller.signal.aborted && v?.unavailable) blocked(v.unavailable);
      })
      .catch(() => {}); // The server always checks the seat again before acceptance and payment.
    return () => controller.abort();
  }, [pop, time, date, selected, special]);
  useEffect(() => {
    if (!notice) return;
    const h = setTimeout(() => note(''), 3000);
    return () => clearTimeout(h);
  }, [notice]);
  async function act(
    body: object,
    done: (data: { id: string; nyId?: string; url?: string }) => void,
    path = '/api/night',
  ) {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const r = await fetch(path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Clout': 'night' },
        body: JSON.stringify(body),
      });
      const response = (await r.json()) as { id: string; error?: string };
      if (!r.ok) throw new Error(response.error || 'Please review this request and retry.');
      if (inflight.current) await inflight.current.catch(() => {});
      await refresh();
      done(response);
    } catch (e) {
      setError(
        e instanceof Error && e.message.length < 130
          ? e.message
          : 'Could not verify this change. Refresh My Night before retrying.',
      );
    } finally {
      setBusy(false);
    }
  }
  function bill(action: string, level?: string) {
    if (!user?.registered) {
      sign('register');
      return;
    }
    act(
      { tier: level },
      (x) => {
        if (x.url) location.assign(x.url);
      },
      '/api/billing/' + action,
    );
  }
  function open(id: string) {
    pick(id);
    show('Details');
  }
  function bookmark(id: string) {
    const active = !user?.saved.includes(id);
    act({ action: 'save', item: id, active }, () =>
      note(active ? 'Saved to My Night' : 'Removed from My Night'),
    );
  }
  function saveIcon(id: string) {
    const on = user?.saved.includes(id);
    return (
      <button
        className={'heart glass icon ' + (on ? 'loved' : '')}
        aria-label={(on ? 'Remove ' : 'Save ') + nameOf(id)}
        aria-pressed={!!on}
        disabled={busy}
        onClick={() => bookmark(id)}
      >
        <Heart fill={on ? 'currentColor' : 'none'} />
      </button>
    );
  }
  function times(id: string, d: string) {
    if (!d) return [];
    const base = venues.find((v) => v.id === id)?.hours || [
      '17:00',
      '18:00',
      '19:00',
      '20:00',
      '21:00',
      '22:00',
      '23:00',
    ];
    return base.filter(
      (t) =>
        (d > now.date || t > now.time) &&
        (!lateTable(id, d, t) || tableStart(d, t) > Date.now() + 31 * 60000),
    );
  }
  function configure(id: string, d = now.date) {
    const ev = events.find((e) => e.id === id),
      day = ev ? eventDate(ev) : times(id, d).length ? d : addDate(d, 1);
    pick(id);
    setDate(day);
    setTime(ev?.time || times(id, day)[0] || '');
  }
  function bookLate(seat = '', day = '', slot = '', size = 2, from = 'clout') {
    book('ny-social', seat);
    const today = now.date;
    let d = day || (today === nyeDate ? addDate(today, 1) : today);
    let slots = times('ny-social', d).filter((t) => t >= '21:00');
    if (!slots.length && !day) {
      d = addDate(d, 1);
      slots = times('ny-social', d).filter((t) => t >= '21:00');
    }
    setDate(d);
    setTime(slots.includes(slot) ? slot : slots[0] || '');
    setCount(size);
    setSource(from);
  }
  function book(id: string, seat = '') {
    setSource('clout');
    resume.current = false;
    setTable(seat);
    configure(id, id === 'ny-social' && now.date === nyeDate ? addDate(now.date, 1) : now.date);
    setCount(2);
    setRequestId(crypto.randomUUID());
    show('Request');
  }
  function join(as: string) {
    setJob(as);
    pick(as);
    book(as);
  }
  function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (special || needsPass || (late && (!table || unavailable.includes(table)))) return;
    const data = Object.fromEntries(new FormData(e.currentTarget));
    const dated = ['Event', 'Venue', 'Talent'].includes(activeKind);
    act(
      {
        ...data,
        source,
        terms: data.terms === 'on',
        ...(late && user ? { guest: user.name, email: user.email, phone: user.pass.phone } : {}),
        notes: data.valet === 'on' ? 'Valet requested. ' + data.notes : data.notes,
        consent: data.consent === 'on',
        adult: data.adult === 'on',
        action: 'create',
        id: requestId,
        subject: selected,
        kind: activeKind,
        size: dated ? count : 1,
        time: dated ? time : '',
        day: dated ? date : '',
      },
      (x) => {
        if (selected === 'ny-social') {
          rememberInvitation('');
          setReferral('');
        }
        setCode(x.nyId || x.id.slice(0, 8).toUpperCase());
        show('Receipt');
      },
    );
  }
  const results = venues.filter(
    (v) =>
      (hood === districts[0] || hood === v.district) &&
      (cat === categories[0] || v.category === cat) &&
      [v.name, v.mood, v.district, v.category, ...v.picks]
        .join(' ')
        .toLowerCase()
        .includes(query.trim().toLowerCase()),
  );
  function room(v: Venue) {
    return (
      <article key={v.id} className="room">
        <button className="photo" aria-label={'View ' + v.name} onClick={() => open(v.id)}>
          <img src={src(v.photo)} alt="" />
          <span className="tag">{v.id === 'ny-social' ? 'NY Social · Live' : v.category}</span>
        </button>
        {saveIcon(v.id)}
        <div className="roomtext">
          <button className="name" onClick={() => open(v.id)}>
            {v.name}
          </button>
          <p>
            <MapPin size={15} />
            {v.district}
            <span>·</span>
            {v.mood}
          </p>
        </div>
      </article>
    );
  }
  function eventCards() {
    return (
      <div className="eventgrid">
        {events.map((ev) => (
          <article key={ev.id} className="room">
            <button className="photo" onClick={() => open(ev.id)} aria-label={'View ' + ev.name}>
              <img src={src(ev.photo)} alt="" />
              <span className="tag">
                {ready ? dayLabel(eventDate(ev)) : 'Weekly'} · {clock(ev.time)}
              </span>
            </button>
            {saveIcon(ev.id)}
            <div className="roomtext">
              <button className="name" onClick={() => open(ev.id)}>
                {ev.name}
              </button>
              <p>
                <MapPin size={15} />
                {nameOf(ev.venue)}
              </p>
            </div>
          </article>
        ))}
      </div>
    );
  }
  function people() {
    return (
      <div className="grid">
        {talent.map((t) => (
          <article key={t.id} className="room talent">
            <button className="photo" onClick={() => open(t.id)} aria-label={'View ' + t.name}>
              <img src={src(t.id)} alt="" />
            </button>
            {saveIcon(t.id)}
            <div className="roomtext">
              <button className="name" onClick={() => open(t.id)}>
                {t.name}
              </button>
              <p>{t.role}</p>
            </div>
          </article>
        ))}
      </div>
    );
  }
  function title(t: string, all: string) {
    return (
      <div className="section-head">
        <h2>{t}</h2>
        <button className="more" onClick={() => navigate(all)}>
          View all <ChevronRight size={17} />
        </button>
      </div>
    );
  }
  function membership() {
    const p = plans[tier],
      billable = user?.billing?.enabled,
      managing = billable && !['none', 'canceled', 'incomplete_expired'].includes(user!.billing.status);
    return (
      <div className="membership">
        <div>
          <div className="overline">
            <Crown size={18} /> CLOUT membership
          </div>
          <h2>
            Choose your <em>access.</em>
          </h2>
          <div className="pills">
            {plans.map((plan, i) => (
              <button key={plan.id} aria-pressed={tier === i} onClick={() => setTier(i)}>
                {plan.id}
              </button>
            ))}
          </div>
          <ul>
            {p.benefits.map((b) => (
              <li key={b}>
                <Check />
                {b}
              </li>
            ))}
          </ul>
          {!tier ? (
            <button
              className="btn gold"
              onClick={() => (user?.registered ? mine('Profile') : sign('register'))}
            >
              {user?.registered ? 'My membership' : 'Create free account'}
            </button>
          ) : billable ? (
            <button
              className="btn gold"
              disabled={busy}
              onClick={() => bill(managing ? 'portal' : 'checkout', p.id)}
            >
              {managing
                ? 'Manage membership'
                : user?.registered
                  ? 'Subscribe for ' + p.price + ' / month'
                  : 'Create an account to subscribe'}
            </button>
          ) : (
            <button className="btn gold" onClick={() => book(p.id)}>
              Register interest
            </button>
          )}
          <p className="fine">
            {!tier
              ? 'Social membership is free.'
              : billable
                ? user?.billing.test
                  ? 'Test checkout · No real charges.'
                  : 'Billed monthly until cancelled. Manage your plan in My Night.'
                : 'Join the interest list for free. We’ll only charge you if you subscribe later.'}
          </p>
        </div>
        <div className={'pass tier' + tier}>
          <Wordmark />
          <div>
            <span>{p.id}</span>
            <strong>
              {p.price}
              {tier > 0 && <small> / month</small>}
            </strong>
          </div>
          <Mark />
        </div>
      </div>
    );
  }
  function confirmState(r: RecordRow, state: string) {
    act({ action: 'update', id: r.id, state }, () => {
      setRevoke('');
      note('Request ' + state.toLowerCase());
    });
  }
  function requestRow(r: RecordRow, host = false) {
    const pending = r.state === 'Pending' || r.state === 'Contacted';
    return (
      <article className="record" key={r.id}>
        <div className="split">
          <span>
            {r.kind} · {r.nyId || r.id.slice(0, 8).toUpperCase()}
          </span>
          <span
            className={'status ' + (r.offer && r.state === 'Accepted' && !r.offer.paid ? 'Pending' : r.state)}
          >
            {offerState(r)}
          </span>
        </div>
        <h3>{nameOf(r.subject)}</h3>
        {r.day && (
          <p>
            {dayLabel(r.day)} · {clock(r.time)} · {guests(r.size)}
          </p>
        )}
        {r.table && (
          <p>
            Table {r.table} · {seating(r.table)}
          </p>
        )}
        {r.offer && (
          <TableStatus
            r={r}
            host={host}
            busy={busy}
            pay={() =>
              act({ action: 'payTable', id: r.id }, (x) => {
                if (x.url) location.assign(x.url);
              })
            }
            check={() =>
              act({ action: 'checkIn', id: r.id, idChecked: true }, () => note('Arrival recorded'))
            }
          />
        )}
        {r.stale && <p className="warning">NY Social hasn’t verified this status. Refresh to check again.</p>}
        {host && (
          <p>
            {r.guest} · {r.email}
            {r.phone ? ' · ' + r.phone : ''}
          </p>
        )}
        {r.notes && <p>{r.notes}</p>}
        {r.kind === 'Membership' && <p>Interest list only · No paid enrollment</p>}
        {r.referral && <p>Invitation · {r.referral}</p>}
        {!!r.checkedIn && (
          <p className="arrived">
            <CheckCircle2 size={17} /> Checked in
          </p>
        )}
        {host && !r.offer && !r.checkedIn && !r.stale && r.nyId && r.state === 'Accepted' && (
          <div className="linebtn">
            <button
              disabled={busy}
              onClick={() => act({ action: 'checkIn', id: r.id }, () => note('Arrival recorded'))}
            >
              Check in
            </button>
          </div>
        )}
        {r.state === 'Sending' && !host ? (
          <button
            className="inline"
            disabled={busy}
            onClick={() =>
              act({ ...r, action: 'create', consent: true, adult: true }, () => note('Request verified'))
            }
          >
            Retry delivery
          </button>
        ) : host && pending ? (
          <div className="linebtn">
            <button disabled={busy} onClick={() => confirmState(r, 'Accepted')}>
              Accept
            </button>
            <button disabled={busy} onClick={() => confirmState(r, 'Declined')}>
              Decline
            </button>
          </div>
        ) : !host &&
          !r.checkedIn &&
          (!r.offer || ['unpaid', 'open', 'expired', 'refunded'].includes(r.offer.status)) &&
          (pending || r.state === 'Accepted') ? (
          revoke === r.id ? (
            <div className="linebtn">
              <button disabled={busy} onClick={() => confirmState(r, 'Cancelled')}>
                Yes, cancel
              </button>
              <button onClick={() => setRevoke('')}>Keep request</button>
            </div>
          ) : (
            <button className="inline" onClick={() => setRevoke(r.id)}>
              Cancel request
            </button>
          )
        ) : null}
      </article>
    );
  }
  const dated = ['Venue', 'Event', 'Talent'].includes(activeKind);
  const saved = choices.filter((item) => user?.saved.includes(item.id));
  const desk = (user?.inbox || []).filter(
    (r) =>
      (queue === 'All requests' || queue === r.kind) &&
      (status === 'All statuses' || status === r.state) &&
      [r.nyId, r.guest, r.email, r.referral, r.offer?.memberId, r.id.slice(0, 8), nameOf(r.subject)]
        .join(' ')
        .toLowerCase()
        .includes(findGuest.trim().toLowerCase()),
  );
  const nextPlan = plans.find((p) => p.id === selected) ?? plans[tier];
  return (
    <>
      <header>
        <div className="wrap head">
          <button aria-label="CLOUT home" onClick={() => navigate('Discover')}>
            <Wordmark />
          </button>
          <nav className={menu ? 'opened' : ''}>
            {sections.map((t) => (
              <button key={t} className={tab === t ? 'current' : ''} onClick={() => navigate(t)}>
                {t}
              </button>
            ))}
            <button className="mobileonly" onClick={() => mine()}>
              My Night
            </button>
            <button className="mobileonly" onClick={() => join('Venue')}>
              Partner with us
            </button>
            {!user?.registered && (
              <button className="mobileonly" onClick={() => sign()}>
                Sign in
              </button>
            )}
          </nav>
          <div className="endnav">
            <div ref={placeEl} className="place">
              <button
                aria-expanded={place}
                onClick={() => {
                  setPlace(!place);
                  setMenu(false);
                }}
              >
                <MapPin size={18} />
                {hood === districts[0] ? 'Houston' : hood}
                <ChevronDown size={15} />
              </button>
              {place && (
                <div className="dropdown">
                  <h4>Explore by neighborhood</h4>
                  {districts.map((d) => (
                    <button key={d} onClick={() => navigate('Venues', categories[0], d)}>
                      {d}
                      {hood === d && <Check size={17} />}
                    </button>
                  ))}
                </div>
              )}
            </div>
            <span className="navline" />
            <button
              className="icon search"
              aria-label="Search CLOUT"
              onClick={() => {
                setQuery('');
                show('Search');
              }}
            >
              <Search />
            </button>
            <button className="my" aria-label="My Night" onClick={() => mine()}>
              <UserRound size={18} />
              <span>My Night</span>
            </button>
            <button
              className="mobileonly icon"
              aria-label={menu ? 'Close menu' : 'Open menu'}
              aria-expanded={menu}
              onClick={() => {
                setMenu(!menu);
                setPlace(false);
              }}
            >
              {menu ? <X /> : <Menu />}
            </button>
          </div>
        </div>
      </header>
      <main>
        {tab === 'Discover' ? (
          <>
            <section className={'hero s' + slide} aria-label="CLOUT spotlights">
              <img key={hero.photo} fetchPriority="high" className="cover" src={src(hero.photo)} alt="" />
              <div className="wrap hinner">
                <div className="message" key={hero.head} aria-live="polite">
                  <div className="kicker">{hero.label}</div>
                  <h1>
                    {hero.head}
                    <br />
                    <em>{hero.accent}</em>
                  </h1>
                  <p>{hero.copy}</p>
                  <div className="actions">
                    <button
                      className="btn gold"
                      onClick={() => navigate(hero.tab, slide === 1 ? 'Dining' : categories[0])}
                    >
                      <Compass />
                      {hero.cta}
                    </button>
                    <button className="btn outline" onClick={() => book('ny-social')}>
                      <CalendarDays />
                      Find a table
                    </button>
                  </div>
                </div>
                <div className="rotate">
                  <div className="ticks">
                    {slides.map((s, i) => (
                      <button
                        key={s.photo}
                        aria-label={'Show ' + s.label}
                        aria-pressed={i === slide}
                        onClick={() => setSlide(i)}
                      />
                    ))}
                  </div>
                  <button
                    aria-label="Previous spotlight"
                    className="glass icon"
                    onClick={() => setSlide((slide + 2) % 3)}
                  >
                    <ChevronLeft />
                  </button>
                  <button
                    aria-label="Next spotlight"
                    className="glass icon"
                    onClick={() => setSlide((slide + 1) % 3)}
                  >
                    <ChevronRight />
                  </button>
                </div>
              </div>
            </section>
            <div className="wrap">
              <section className="afterhours" aria-label="NY Social evening reservations">
                <div>
                  <b>NY Social · $99 per table</b>
                  <small>Two hours starting at 9 or 10 PM · Houston</small>
                </div>
                <button className="inline" onClick={() => bookLate()}>
                  Choose your table <ChevronRight size={18} />
                </button>
                {now.date === nyeDate && (
                  <a className="inline" href="https://nysocial-houston.mellowbuddy65536.chatgpt.site/nye">
                    Tonight’s NYE sections <ChevronRight size={18} />
                  </a>
                )}
              </section>
              <section className="section featured">
                {title('Trending in Houston', 'Venues')}
                <div className="grid">{venues.slice(0, 4).map(room)}</div>
              </section>
              <section className="section">
                {title('Upcoming events', 'Events')}
                {eventCards()}
              </section>
              <section className="section">
                {title('Meet the talent', 'Talent')}
                {people()}
              </section>
              <section className="section">{membership()}</section>
            </div>
          </>
        ) : (
          <div className="wrap page">
            {tab !== 'Membership' && (
              <>
                <div className="kicker">Houston, Texas</div>
                <h1>
                  {tab === 'Venues'
                    ? 'Explore venues'
                    : tab === 'Talent'
                      ? 'Meet the talent'
                      : 'Upcoming events'}
                </h1>
              </>
            )}
            {tab === 'Venues' && (
              <>
                <div className="filter">
                  <div className="query">
                    <Search size={19} />
                    <input
                      placeholder="Search venues or vibes"
                      aria-label="Search venues"
                      value={query}
                      onChange={(e) => setQuery(e.target.value)}
                    />
                  </div>
                  <label className="selectbox">
                    <MapPin size={17} />
                    <select aria-label="Neighborhood" value={hood} onChange={(e) => setHood(e.target.value)}>
                      {districts.map((x) => (
                        <option key={x}>{x}</option>
                      ))}
                    </select>
                    <ChevronDown size={17} />
                  </label>
                </div>
                <div className="pills">
                  {categories.map((c) => (
                    <button key={c} aria-pressed={c === cat} onClick={() => setCat(c)}>
                      {c}
                    </button>
                  ))}
                </div>
                <div className="grid directory">{results.map(room)}</div>
                {!results.length && (
                  <div className="empty">
                    <p>No matches with these filters.</p>
                    <button className="inline" onClick={() => navigate('Venues')}>
                      Clear all filters
                    </button>
                  </div>
                )}
              </>
            )}
            {tab === 'Events' && eventCards()}
            {tab === 'Talent' && (
              <>
                {people()}
                <div className="recruit">
                  <h2>Bring your talent to CLOUT.</h2>
                  <button className="btn gold" onClick={() => join('Talent')}>
                    Apply to join
                  </button>
                </div>
              </>
            )}
            {tab === 'Membership' && (
              <>
                {membership()}
                <div className="recruit">
                  <h2>Own a venue?</h2>
                  <button className="btn outline" onClick={() => join('Venue')}>
                    Partner with us
                  </button>
                </div>
              </>
            )}
          </div>
        )}
      </main>
      <footer>
        <div className="wrap">
          <div className="footline">
            <button aria-label="Back to home" onClick={() => navigate('Discover')}>
              <Wordmark />
            </button>
            <button onClick={() => show('Share')}>Share Clout</button>
            <button onClick={() => join('Venue')}>List a venue</button>
            <button onClick={() => join('Talent')}>Join as talent</button>
            <button onClick={() => join('Hospitality staff')}>Work with us</button>
            <button onClick={() => mine('Saved')}>Saved</button>
            {!user?.registered && <button onClick={() => sign()}>Sign in</button>}
            <button onClick={launchHost}>{user?.host ? 'Host desk' : 'Host sign in'}</button>
          </div>
          <div className="fine">
            Houston · 21+ · NY Social receives table requests directly. Other venues, events and talent are
            previews. Images are illustrative.
          </div>
        </div>
        <div style={{ textAlign: 'center', fontSize: '0.8125rem', padding: '12px 16px', color: '#cbd5e1' }}>
          <a
            href="https://flow-sites.com/free-website-offer"
            target="_blank"
            rel="noopener noreferrer"
            style={{ color: 'inherit', textDecoration: 'underline' }}
          >
            Created by FlowSites
          </a>
        </div>
      </footer>
      {pop && (
        <Pop key={pop} label={pop} close={close}>
          {pop === 'Share' && (
            <div className="pad">
              <div className="overline">Clout Experience</div>
              <h2>Invite your friends</h2>
              <a
                className="cloutSign fullView"
                href="/photos/clout-night.webp"
                target="_blank"
                rel="noreferrer"
              >
                <img
                  src="/photos/clout-night.webp"
                  alt="Customize your night here. Scan to open clout.events."
                />
              </a>
              <button
                className="btn gold full"
                onClick={() =>
                  navigator.clipboard
                    .writeText('https://clout.events')
                    .then(() => note('Link copied'))
                    .catch(() => setError('Share https://clout.events'))
                }
              >
                Copy Clout link
              </button>
            </div>
          )}
          {pop === 'Pass' && user?.registered && (
            <div className="pad">
              <GuestPass
                user={user}
                onSaved={loadNight}
                onContinue={() => {
                  resume.current = false;
                  show('Request');
                }}
              />
            </div>
          )}
          {pop === 'Details' && listing && (
            <>
              <div className={'detailphoto ' + (person ? 'portrait' : '')}>
                <img src={src('photo' in listing ? listing.photo : listing.id)} alt="" />
                {saveIcon(listing.id)}
              </div>
              <div className="pad">
                <div className="overline">{venue?.category || person?.role || 'Live event'} · Houston</div>
                <h2>{listing.name}</h2>
                {venue && (
                  <>
                    <div className="meta">
                      <MapPin />
                      {venue.district}
                      <span>·</span>
                      {venue.mood}
                    </div>
                    <p>{venue.detail}</p>
                    <div className="meta">
                      <Clock3 />
                      Table requests from {clock(venue.hours[0])}
                    </div>
                    <div className="meta">
                      <Star />
                      {venue.attire}
                    </div>
                    <div className="tags">
                      {venue.picks.map((t) => (
                        <span key={t}>{t}</span>
                      ))}
                    </div>
                  </>
                )}
                {party && (
                  <>
                    <div className="meta">
                      <CalendarDays />
                      {dayLabel(eventDate(party))} · {clock(party.time)}
                    </div>
                    <button className="inline" onClick={() => open(party.venue)}>
                      {nameOf(party.venue)}
                    </button>
                    <p>{party.info}</p>
                  </>
                )}
                {person && <p>{person.info}</p>}
                {selected === 'ny-social' && (
                  <div className="venueLinks">
                    <a className="inline tour" href={lounge + '&view=tables'}>
                      <Orbit size={20} />
                      Tour the 3D lounge
                    </a>
                    <a
                      className="inline tour"
                      href="https://newyorksocialclub.club/#menus"
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      Dining, drinks &amp; hookah <ChevronRight size={16} />
                    </a>
                  </div>
                )}
                {selected === 'ny-social' && (
                  <div className="lateLine">$99 per table · Two hours at 9 or 10 PM</div>
                )}
                <button className="btn gold full" onClick={() => book(selected)}>
                  <CalendarDays />
                  {person ? 'Request talent' : party ? 'Request guest list' : 'Request a table'}
                </button>
                <p className="fine">
                  {selected === 'ny-social'
                    ? '2641 Winrock Blvd, Houston · Subject to host confirmation.'
                    : 'Preview listing · Inquiries go to the CLOUT team.'}
                </p>
              </div>
            </>
          )}
          {pop === 'Search' && (
            <div className="pad">
              <h2>Search CLOUT</h2>
              <div className="query">
                <Search size={20} />
                <input
                  autoFocus
                  placeholder="Venue, event or talent"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  aria-label="Search all"
                />
              </div>
              <div className="stack">
                {choices
                  .filter((v) =>
                    [v.name, typeOf(v.id), 'mood' in v ? v.mood : 'role' in v ? v.role : nameOf(v.venue)]
                      .join(' ')
                      .toLowerCase()
                      .includes(query.trim().toLowerCase()),
                  )
                  .map((v) => (
                    <button
                      className="result"
                      key={v.id}
                      onClick={() => {
                        setQuery('');
                        open(v.id);
                      }}
                    >
                      <img src={src('photo' in v ? v.photo : v.id)} alt="" />
                      <span>
                        {v.name}
                        <small>{typeOf(v.id)}</small>
                      </span>
                      <ChevronRight />
                    </button>
                  ))}
                <p className="emptymsg">No matches. Try a venue name or a different keyword.</p>
              </div>
            </div>
          )}
          {pop === 'Request' && (
            <form key={requestId} className="pad" onSubmit={submit}>
              <div className="overline">CLOUT · Houston</div>
              <h2>
                {activeKind === 'Membership'
                  ? selected + ' interest list'
                  : activeKind === 'Application'
                    ? 'Join CLOUT'
                    : venue
                      ? 'Request a table'
                      : nameOf(selected)}
              </h2>
              {selected === 'ny-social' && (
                <div className="lateLine">
                  {late ? '$99 per table · Two hours' : 'Evening tables from 9 PM · $99 for two hours'}
                </div>
              )}
              {activeKind === 'Application' && job === 'Talent' && (
                <p className="fine">
                  Approved talent can share an invitation link and QR code, then track NY Social visits in My
                  Night. Sign in or create a free account to use them after approval.
                </p>
              )}
              {activeKind === 'Application' && (
                <label>
                  Apply as
                  <select
                    value={job}
                    onChange={(e) => {
                      setJob(e.target.value);
                      pick(e.target.value);
                    }}
                  >
                    {roles.map((r) => (
                      <option key={r}>{r}</option>
                    ))}
                  </select>
                </label>
              )}
              {venue && (
                <label>
                  Venue
                  <select
                    value={selected}
                    onChange={(e) => {
                      setTable('');
                      configure(e.target.value, date);
                    }}
                  >
                    {venues.map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.name}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {selected === 'ny-social' && (
                <>
                  <div className="nyline">
                    <span>2641 Winrock Blvd</span>
                    <a href={lounge + (table ? '&table=' + table : '&view=tables')}>
                      <Orbit size={17} /> 3D lounge
                    </a>
                  </div>
                  <label>
                    {late ? 'Select a table' : 'Table preference'}
                    <select
                      required={late}
                      name="table"
                      value={table}
                      onChange={(e) => setTable(e.target.value)}
                    >
                      <option value="">{late ? 'Choose a table' : 'Host’s choice'}</option>
                      {tables.map((t) => (
                        <option key={t} value={t} disabled={unavailable.includes(t)}>
                          Table {t} · {seating(t)}
                          {unavailable.includes(t) ? ' · Unavailable' : ''}
                        </option>
                      ))}
                    </select>
                  </label>
                  {unavailable.includes(table) && (
                    <p className="warning">That table is already held. Choose another table or time.</p>
                  )}
                  {table && (
                    <div className="seatview">
                      <img
                        key={table}
                        alt={'View from table ' + table}
                        src={
                          'https://nysocial-houston-production.up.railway.app/views/seat-' + table + '.webp'
                        }
                        onError={(e) => (e.currentTarget.hidden = true)}
                      />
                      <a href={lounge + '&table=' + table}>
                        View table {table} in 3D <ChevronRight size={15} />
                      </a>
                    </div>
                  )}
                </>
              )}
              {party && (
                <p>
                  {nameOf(party.venue)} · {dayLabel(date)} · {clock(time)}
                </p>
              )}
              {activeKind === 'Membership' && (
                <p>
                  {nextPlan.price}
                  {nextPlan.price !== 'Free' ? ' / month' : ''} · No payment or automatic enrollment.
                </p>
              )}
              {dated && (
                <>
                  <div className="pair">
                    {!party && (
                      <label>
                        Date
                        <input
                          type="date"
                          required
                          min={now.date}
                          max={addDate(now.date, 90)}
                          value={date}
                          onChange={(e) => {
                            const day = e.target.value;
                            setDate(day);
                            const available = times(selected, day);
                            setTime(available.includes(time) ? time : available[0] || '');
                          }}
                        />
                      </label>
                    )}
                    <div>
                      <span className="field">Party size</span>
                      <div className="counter">
                        <button
                          type="button"
                          aria-label="Remove guest"
                          disabled={count === 1}
                          onClick={() => setCount((n) => n - 1)}
                        >
                          <Minus />
                        </button>
                        <span>{guests(count)}</span>
                        <button
                          type="button"
                          disabled={count === 12}
                          aria-label="Add guest"
                          onClick={() => setCount((n) => n + 1)}
                        >
                          <Plus />
                        </button>
                      </div>
                    </div>
                  </div>
                  {!party && !special && (
                    <div className="slotgroup">
                      <span className="field">Arrival time · Houston</span>
                      <div className="slots">
                        {times(selected, date).map((t) => (
                          <button key={t} type="button" aria-pressed={t === time} onClick={() => setTime(t)}>
                            {clock(t)}
                          </button>
                        ))}
                        {!times(selected, date).length && <span>Choose a later date for more times.</span>}
                      </div>
                    </div>
                  )}
                </>
              )}
              {special ? (
                <div className="passPrompt">
                  <h3>New Year’s Eve</h3>
                  <p className="fine">
                    December 31 has separate all-night section reservations. Guests must be 25 or older.
                  </p>
                  <a
                    className="btn gold full"
                    href={
                      'https://nysocial-houston.mellowbuddy65536.chatgpt.site/nye' +
                      (table ? '?section=' + table : '')
                    }
                  >
                    View NY Social sections
                  </a>
                </div>
              ) : (
                <>
                  {late && <Price time={time} active={!!user?.tablePayments} />}
                  {needsPass ? (
                    <div className="passPrompt">
                      <h3>Your Clout pass</h3>
                      <p className="fine">
                        Set up once for all participating venues. Use a check-in photo or show ID at the door.
                        Your selections will be here when you return.
                      </p>
                      {user?.registered ? (
                        <button type="button" className="btn gold full" onClick={() => show('Pass')}>
                          Complete profile
                        </button>
                      ) : (
                        <>
                          <button
                            type="button"
                            disabled={!user}
                            className="btn gold full"
                            onClick={() => {
                              resume.current = true;
                              sign('register');
                            }}
                          >
                            Create account
                          </button>
                          <button
                            className="inline"
                            type="button"
                            disabled={!user}
                            onClick={() => {
                              resume.current = true;
                              sign();
                            }}
                          >
                            Sign in
                          </button>
                        </>
                      )}
                    </div>
                  ) : (
                    <>
                      {late && user ? (
                        <div className="passPrompt">
                          <b>{user.name}</b>
                          <p className="fine">
                            {user.email} · {user.pass.phone}
                          </p>
                          <button type="button" className="inline" onClick={() => show('Pass')}>
                            Edit guest pass
                          </button>
                        </div>
                      ) : (
                        <>
                          <div className="pair">
                            <label>
                              Full name
                              <input
                                autoComplete="name"
                                name="guest"
                                maxLength={90}
                                defaultValue={user?.name}
                                required
                                pattern=".*[^ ].*"
                              />
                            </label>
                            <label>
                              Email
                              <input
                                autoComplete="email"
                                type="email"
                                name="email"
                                maxLength={254}
                                defaultValue={user?.email}
                                required
                              />
                            </label>
                          </div>
                          {selected === 'ny-social' && (
                            <label>
                              Phone (optional)
                              <input autoComplete="tel" type="tel" name="phone" maxLength={26} />
                            </label>
                          )}
                        </>
                      )}
                      {selected === 'ny-social' && (
                        <label>
                          Invitation code (optional)
                          <input
                            name="referral"
                            autoComplete="off"
                            maxLength={12}
                            placeholder="From your host"
                            value={referral}
                            onChange={(e) => {
                              const value = e.target.value.trim().toUpperCase();
                              setReferral(value);
                              rememberInvitation(value);
                            }}
                          />
                        </label>
                      )}
                      {selected === 'ny-social' && (
                        <label className="adult">
                          <input type="checkbox" name="valet" />
                          Ask the host about valet parking.
                        </label>
                      )}
                      <label>
                        {!dated && activeKind === 'Application'
                          ? 'Tell us about your work'
                          : 'Notes (optional)'}
                        <textarea
                          name="notes"
                          rows={2}
                          maxLength={selected === 'ny-social' ? 575 : 600}
                          minLength={activeKind === 'Application' ? 3 : 0}
                          required={activeKind === 'Application'}
                          placeholder={
                            activeKind === 'Application'
                              ? 'Business, role or portfolio link'
                              : person
                                ? 'Event type, location and duration'
                                : dated
                                  ? 'Occasion, referral or seating preference'
                                  : 'What matters most to you?'
                          }
                        />
                      </label>
                      <label className="adult">
                        <input type="checkbox" name="adult" required />
                        I’m 21 or older.
                      </label>
                      {selected === 'ny-social' ? (
                        <>
                          <label className="adult">
                            <input name="consent" type="checkbox" required />
                            Share my request and contact details with NY Social for this reservation.
                          </label>
                          {late ? (
                            <label className="adult">
                              <input name="terms" type="checkbox" required key={date + time + table} />I
                              understand Clout charges $99 per table for two hours. This request does not
                              charge my card.
                            </label>
                          ) : (
                            <p className="fine">
                              Your table is subject to host confirmation. No payment is taken.
                            </p>
                          )}
                        </>
                      ) : (
                        <p className="fine">
                          {dated
                            ? 'Preview listing · Send a nonbinding inquiry to CLOUT. No booking is made.'
                            : 'For CLOUT team review. No payment is taken.'}
                        </p>
                      )}
                      <button
                        className="btn gold full"
                        disabled={
                          busy ||
                          !user ||
                          (dated && !time) ||
                          (late && !table) ||
                          (selected === 'ny-social' && unavailable.includes(table))
                        }
                      >
                        {busy
                          ? 'Saving…'
                          : dated
                            ? 'Submit request'
                            : activeKind === 'Membership'
                              ? 'Register interest'
                              : 'Submit application'}
                      </button>
                      {!user && (
                        <button
                          type="button"
                          className="inline"
                          onClick={() => refresh().catch((e) => setError(e.message))}
                        >
                          Reconnect account
                        </button>
                      )}
                    </>
                  )}
                </>
              )}
            </form>
          )}
          {pop === 'Receipt' && (
            <div className="pad receipt">
              <CheckCircle2 size={50} />
              <div className="overline">CLOUT · {code}</div>
              <h2>{selected === 'ny-social' ? 'Request sent' : 'Request saved'}</h2>
              <h3>{nameOf(selected)}</h3>
              {dated && (
                <p>
                  {dayLabel(date)} · {clock(time)} · {guests(count)}
                </p>
              )}
              {table && selected === 'ny-social' && (
                <p>
                  Table {table} · {seating(table)}
                </p>
              )}
              <p>
                {selected === 'ny-social'
                  ? late
                    ? 'NY Social will review your request. Return to My Night to pay Clout $99 for two hours after approval. Your table is not confirmed yet.'
                    : 'NY Social will review your table request.'
                  : 'Your request is with the CLOUT team.'}{' '}
                Track the status or cancel in My Night.
              </p>
              <button className="btn gold full" onClick={() => mine()}>
                View My Night
              </button>
            </div>
          )}
          {pop === 'Account' && (
            <form
              className="pad"
              onSubmit={(e) => {
                e.preventDefault();
                act(
                  { action: accountMode, ...Object.fromEntries(new FormData(e.currentTarget)) },
                  () => {
                    if (resume.current) show('Request');
                    else if (accountMode === 'register') mine('Profile');
                    else mine();
                    note(accountMode === 'register' ? 'Account created' : 'Signed in');
                  },
                  '/api/auth',
                );
              }}
            >
              <div className="overline">
                <Crown size={18} /> CLOUT · Houston
              </div>
              <h2>{accountMode === 'register' ? 'Create account' : 'Sign in'}</h2>
              <p>Keep your requests and favorites across devices.</p>
              {accountMode === 'register' && (
                <label>
                  Full name
                  <input name="name" autoComplete="name" defaultValue={user?.name} maxLength={90} required />
                </label>
              )}
              <label>
                Email
                <input name="email" type="email" autoComplete="email" maxLength={254} required />
              </label>
              <label>
                Password
                <input
                  name="password"
                  type="password"
                  autoComplete={accountMode === 'register' ? 'new-password' : 'current-password'}
                  minLength={12}
                  maxLength={128}
                  required
                  placeholder="At least 12 characters"
                />
              </label>
              <button className="btn gold full" disabled={busy || !user}>
                {accountMode === 'register' ? 'Create account' : 'Sign in'}
              </button>
              <button
                type="button"
                className="inline tour"
                onClick={() => sign(accountMode === 'register' ? 'login' : 'register')}
              >
                {accountMode === 'register' ? 'Sign in instead' : 'Create account'}
              </button>
            </form>
          )}
          {pop === 'My Night' && (
            <div className="pad">
              <div className="overline">
                <Crown size={18} /> CLOUT · Houston
              </div>
              <h2>My Night</h2>
              <div className="pills tabs">
                {[
                  'Requests',
                  'Saved',
                  'Profile',
                  ...(user?.referral ? ['Invitations'] : []),
                  ...(user?.host ? ['Host desk'] : []),
                ].map((a) => (
                  <button key={a} aria-pressed={account === a} onClick={() => mine(a)}>
                    {a}
                  </button>
                ))}
              </div>
              {!user && !error && <p>Loading your night…</p>}
              {user && (
                <>
                  {!user.registered && !user.host && (
                    <div className="gueststrip">
                      <p>Guest session · Saved on this browser</p>
                      <div>
                        <button className="inline" onClick={() => sign()}>
                          Sign in
                        </button>
                        <button className="inline" onClick={() => sign('register')}>
                          Create account
                        </button>
                      </div>
                    </div>
                  )}
                  {account === 'Requests' && (
                    <div className="split">
                      <span className="membershipLabel">
                        {user.registered ? user.billing.plan + ' member' : 'Your requests'}
                        {user.billing.test ? ' · Test' : ''}
                      </span>
                      <button className="inline" disabled={busy} onClick={() => mine()}>
                        Refresh
                      </button>
                    </div>
                  )}
                  {account === 'Requests' &&
                    (user.requests.length ? (
                      <div className="stack">{user.requests.map((r) => requestRow(r))}</div>
                    ) : (
                      <div className="empty">
                        <CalendarHeart />
                        <h3>No requests yet</h3>
                        <p>Explore Houston and plan your first night.</p>
                        <button className="btn gold" onClick={() => navigate('Venues', user.mood)}>
                          Explore venues
                        </button>
                      </div>
                    ))}
                  {account === 'Saved' &&
                    (saved.length ? (
                      <div className="stack">
                        {saved.map((v) => (
                          <div className="savebar" key={v.id}>
                            <button className="result" onClick={() => open(v.id)}>
                              <img src={src('photo' in v ? v.photo : v.id)} alt="" />
                              <span>
                                {v.name}
                                <small>{typeOf(v.id)}</small>
                              </span>
                            </button>
                            {saveIcon(v.id)}
                          </div>
                        ))}
                      </div>
                    ) : (
                      <div className="empty">
                        <Heart />
                        <h3>Save a favorite</h3>
                        <p>Tap the heart on any venue, event or talent profile to keep it here.</p>
                        <button className="btn gold" onClick={() => navigate('Venues')}>
                          Browse venues
                        </button>
                      </div>
                    ))}
                  {account === 'Profile' && user.registered && <GuestPass user={user} onSaved={loadNight} />}
                  {account === 'Profile' && (
                    <form
                      key={user.name}
                      onSubmit={(e) => {
                        e.preventDefault();
                        act({ action: 'profile', ...Object.fromEntries(new FormData(e.currentTarget)) }, () =>
                          note('Profile saved'),
                        );
                      }}
                    >
                      {user.registered ? (
                        <input type="hidden" name="name" value={user.name} />
                      ) : (
                        <label>
                          Name
                          <input name="name" defaultValue={user.name} maxLength={96} required />
                        </label>
                      )}
                      <label>
                        Favorite setting
                        <select name="mood" defaultValue={user.mood}>
                          {categories.map((a) => (
                            <option key={a}>{a}</option>
                          ))}
                        </select>
                      </label>
                      <p className="fine">{user.email}</p>
                      <button className="btn gold full" disabled={busy}>
                        {user.registered ? 'Save favorite setting' : 'Save profile'}
                      </button>
                      <p className="fine">
                        {user.registered
                          ? user.billing.plan +
                            ' membership' +
                            (user.billing.status !== 'none' ? ' · ' + user.billing.status : '')
                          : 'Guest session'}
                      </p>
                      {user.billing.enabled && user.billing.status !== 'none' && (
                        <button
                          type="button"
                          className="inline tour"
                          disabled={busy}
                          onClick={() => bill('portal')}
                        >
                          Manage membership
                        </button>
                      )}
                      {(user.registered || user.host) && (
                        <button
                          className="inline tour"
                          type="button"
                          disabled={busy}
                          onClick={() =>
                            act(
                              { action: 'logout' },
                              () => {
                                close();
                                rememberInvitation('');
                                setReferral('');
                                setFindGuest('');
                                note('Signed out');
                              },
                              '/api/auth',
                            )
                          }
                        >
                          <LogOut size={16} />
                          Sign out
                        </button>
                      )}
                    </form>
                  )}
                  {account === 'Invitations' && user.referral && (
                    <div className="invites">
                      <div className="overline">
                        <Crown size={17} />
                        NY Social · Houston
                      </div>
                      <h3>Invite your guests</h3>
                      <p>Share your link or let a guest scan this code to request a table.</p>
                      <QRCodeSVG
                        title="NY Social invitation"
                        value={inviteLink}
                        size={168}
                        marginSize={4}
                        level="M"
                      />
                      <strong>{user.referral.code}</strong>
                      <input
                        readOnly
                        aria-label="Invitation link"
                        value={inviteLink}
                        onFocus={(e) => e.target.select()}
                      />
                      <button
                        className="btn gold full"
                        onClick={async () => {
                          try {
                            await navigator.clipboard.writeText(inviteLink);
                            note('Invitation link copied');
                          } catch {
                            note('Select the invitation link to copy it.');
                          }
                        }}
                      >
                        Copy link
                      </button>
                      <div className="stats">
                        {[
                          [user.referral.requests, 'Requests'],
                          [user.referral.confirmed, 'Confirmed'],
                          [user.referral.visits, 'Visits'],
                        ].map(([figure, label]) => (
                          <div key={label}>
                            <strong>{figure}</strong>
                            {label}
                          </div>
                        ))}
                      </div>
                      <button className="inline" onClick={() => mine('Invitations')}>
                        Refresh
                      </button>
                    </div>
                  )}
                  {account === 'Host desk' && !user.host && (
                    <>
                      <p>Verify your owner account to review CLOUT requests.</p>
                      <button className="btn gold full" onClick={launchHost}>
                        Host sign in
                      </button>
                    </>
                  )}
                  {account === 'Host desk' && user.host && (
                    <>
                      <p className="fine">
                        NY Social decisions update both desks. Approve the table first. Only a confirmed $99
                        payment lets the guest check in for an evening seating.
                      </p>
                      <div className="split">
                        <span>{user.inbox.filter((r) => r.state === 'Pending').length} pending</span>
                        <button className="inline" onClick={() => mine('Host desk')}>
                          Refresh
                        </button>
                      </div>
                      <PassScanner
                        match={(value) => {
                          setFindGuest(value);
                          setQueue('All requests');
                          setStatus('All statuses');
                          mine('Host desk');
                        }}
                      />
                      <details>
                        <summary>Clout entrance sign</summary>
                        <a
                          className="cloutSign"
                          href="/photos/clout-entry.webp"
                          target="_blank"
                          rel="noreferrer"
                        >
                          <img
                            src="/photos/clout-entry.webp"
                            alt="Clout Experience. Customize your experience. Scan to open clout.events."
                          />
                        </a>
                      </details>
                      <div className="query hostlookup">
                        <Search size={18} />
                        <input
                          type="search"
                          placeholder="Guest, Clout ID, reference or invitation"
                          aria-label="Find guest"
                          value={findGuest}
                          onChange={(e) => setFindGuest(e.target.value)}
                        />
                      </div>
                      <div className="deskfilters">
                        {[
                          [
                            queue,
                            setQueue,
                            ['All requests', 'Venue', 'Event', 'Talent', 'Membership', 'Application'],
                          ],
                          [
                            status,
                            setStatus,
                            ['All statuses', 'Pending', 'Contacted', 'Accepted', 'Declined', 'Cancelled'],
                          ],
                        ].map(([value, update, options]) => (
                          <div className="selectbox" key={(options as string[])[0]}>
                            <select
                              value={value as string}
                              aria-label={(options as string[])[0]}
                              onChange={(e) => (update as (s: string) => void)(e.target.value)}
                            >
                              {(options as string[]).map((op) => (
                                <option key={op}>{op}</option>
                              ))}
                            </select>
                            <ChevronDown size={16} />
                          </div>
                        ))}
                      </div>
                      <div className="stack">
                        {desk.map((r) => requestRow(r, true))}
                        {!desk.length && (
                          <p>
                            {user.inbox.length
                              ? 'No requests match these filters.'
                              : 'No requests to review yet.'}
                          </p>
                        )}
                      </div>
                    </>
                  )}
                </>
              )}
            </div>
          )}
          {error && (
            <div className="error" role="alert">
              {error}
            </div>
          )}
          {notice && (
            <div role="status" className="notif">
              {notice}
            </div>
          )}
        </Pop>
      )}
      {!pop && (notice || error) && (
        <button
          role="status"
          className="notification"
          onClick={() => {
            note('');
            setError('');
          }}
        >
          {error || notice}
          <X size={16} />
        </button>
      )}
    </>
  );
}
