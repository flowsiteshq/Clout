export const venues = [
  {
    id: 'ny-social',
    name: 'NY Social',
    district: 'Houston',
    category: 'Dining',
    mood: 'Steakhouse & lounge',
    photo: 'social',
    detail:
      'Order Uptown Vibes tacos or a SoHo New York strip, then explore the signature cocktails and hookah menu.',
    hours: ['18:00', '19:00', '20:00', '21:00', '22:00'],
    attire: 'Dressy casual',
    picks: ['Dinner', 'Cocktails', 'Hookah'],
  },
  {
    id: 'violet',
    name: 'The Violet Room',
    district: 'Downtown',
    category: 'Nightlife',
    mood: 'Hip-hop & R&B',
    photo: 'violet',
    detail:
      'Dark booths frame a violet dance floor. Book a spot by the DJ for Southern hip-hop, R&B and a reason to stay out late.',
    hours: ['21:00', '21:30', '22:00', '22:30', '23:00'],
    attire: 'Nightlife chic',
    picks: ['Dance floor', 'Bottle service', 'Resident DJ'],
  },
  {
    id: 'afterglow',
    name: 'Afterglow Rooftop',
    district: 'Midtown',
    category: 'Rooftop',
    mood: 'Cocktails & skyline',
    photo: 'afterglow',
    detail:
      'Watch the city light up from a low sofa on the terrace. Come for a round of sunset spritzes and stay for a set of soulful house.',
    hours: ['17:00', '18:00', '19:00', '20:00', '21:00'],
    attire: 'Smart casual',
    picks: ['Terrace', 'House music', 'Skyline views'],
  },
  {
    id: 'noir',
    name: 'Noir Social House',
    district: 'Montrose',
    category: 'Lounge',
    mood: 'Champagne & soul',
    photo: 'toast',
    detail:
      'Share a bottle with friends in a tucked-away lounge. The booths are set back from the sound system so there’s room for conversation.',
    hours: ['19:00', '20:00', '21:00', '22:00', '23:00'],
    attire: 'Evening wear',
    picks: ['Private booths', 'Celebrations', 'Champagne'],
  },
  {
    id: 'rouge',
    name: 'Rouge',
    district: 'Montrose',
    category: 'Lounge',
    mood: 'Cocktail bar',
    photo: 'rose',
    detail:
      'Pull up a velvet stool for a house cocktail or a zero-proof pairing. A small, candlelit room for a date or a quiet catch-up.',
    hours: ['17:00', '18:30', '20:00', '21:30'],
    attire: 'Smart casual',
    picks: ['Cocktails', 'Zero proof', 'Date night'],
  },
  {
    id: 'blue',
    name: 'The Blue Note Room',
    district: 'Downtown',
    category: 'Live music',
    mood: 'Jazz & supper club',
    photo: 'jazz',
    detail:
      'A small stage, a vintage microphone and candlelit tables. Settle in for dinner and an intimate performance of jazz standards and soul.',
    hours: ['18:30', '20:00', '21:30'],
    attire: 'Dressy casual',
    picks: ['Jazz', 'Supper club', 'Live vocals'],
  },
  {
    id: 'ember',
    name: 'Ember & Oak',
    district: 'River Oaks',
    category: 'Dining',
    mood: 'Modern chophouse',
    photo: 'steak',
    detail:
      'An open fire, dry-aged cuts and a cellar of bold reds anchor this intimate dining room. Ask for a booth near the kitchen.',
    hours: ['17:30', '18:30', '19:30', '20:30'],
    attire: 'Smart casual',
    picks: ['Wine pairings', 'Dinner', 'Wood-fired'],
  },
  {
    id: 'stereo',
    name: 'Stereo Club',
    district: 'Midtown',
    category: 'Nightlife',
    mood: 'Dance & global beats',
    photo: 'dj',
    detail:
      'A sound-first club where Houston selectors spin Afrobeats, house and dancehall. Reserve a booth just beyond the dance floor.',
    hours: ['21:00', '22:00', '23:00'],
    attire: 'Nightlife chic',
    picks: ['Afrobeats', 'Booths', 'Dance floor'],
  },
];
export type Venue = (typeof venues)[number];
export const events = [
  {
    id: 'velvet',
    name: 'Velvet Sessions',
    venue: 'blue',
    day: 5,
    time: '20:00',
    photo: 'jazz',
    info: 'An intimate Friday set of neo-soul favorites with a live trio. Plan to arrive before the first song.',
  },
  {
    id: 'frequency',
    name: 'Midnight Frequency',
    venue: 'violet',
    day: 6,
    time: '22:00',
    photo: 'dj',
    info: 'Saturday night hip-hop and R&B, from Houston classics to the latest club cuts.',
  },
  {
    id: 'sundown',
    name: 'Sundown Social',
    venue: 'afterglow',
    day: 0,
    time: '17:00',
    photo: 'rose',
    info: 'End the weekend on the terrace with slow house, seasonal cocktails and the last light over the city.',
  },
];
export const talent = [
  {
    id: 'malik',
    name: 'Malik Jones',
    role: 'DJ',
    info: 'A selector with a taste for Southern hip-hop, Afrobeats and soulful house. Available for lounge sets and private parties.',
  },
  {
    id: 'noelle',
    name: 'Noelle Carter',
    role: 'Event host',
    info: 'A warm welcome for birthday dinners, brand events and private celebrations. Specializes in guest introductions and keeping the evening moving.',
  },
  {
    id: 'lena',
    name: 'Lena Simone',
    role: 'Vocalist',
    info: 'Live neo-soul, jazz and R&B. Choose a solo performance for a small room or request a full band for a special occasion.',
  },
  {
    id: 'marco',
    name: 'Marco Reyes',
    role: 'Mixologist',
    info: 'Custom menus for private gatherings and tasting events. Ask about seasonal ingredients and zero-proof options.',
  },
];
export const plans = [
  {
    id: 'Social',
    price: 'Free',
    benefits: ['Save your favorite venues', 'Request tables and events', 'Plan your night'],
  },
  {
    id: 'Clout',
    price: '$99.99',
    benefits: ['25 communication coins', 'VIP table requests', 'Valet reservation access'],
  },
  {
    id: 'Mega',
    price: '$299',
    benefits: ['50 welcome coins', 'Priority VIP table requests', 'Priority talent requests'],
  },
  {
    id: 'Ultra',
    price: '$499',
    benefits: ['100 welcome coins', 'Private event invitations', 'Priority VIP entry'],
  },
  {
    id: 'Boss',
    price: '$1,000',
    benefits: ['150 welcome coins', 'Private CLOUT invitations', 'Gold Check eligibility'],
  },
];
export const categories = ['All venues', 'Dining', 'Nightlife', 'Rooftop', 'Lounge', 'Live music'];
export const roles = ['Talent', 'Venue', 'Hospitality staff'];
export const choices = [...venues, ...events, ...talent];
export const nameOf = (id: string) => choices.find((v) => v.id === id)?.name || id;
export const districts = [
  'All Houston',
  ...new Set(venues.map((v) => v.district).filter((d) => d !== 'Houston')),
];
export const guests = (n: number) => n + ' guest' + (n === 1 ? '' : 's');
export const clock = (t: string) =>
  (Number(t.slice(0, 2)) % 12 || 12) + t.slice(2) + (Number(t.slice(0, 2)) >= 12 ? ' PM' : ' AM');
export function nowInHouston() {
  const a = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Chicago',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date());
  const part = (type: string) => a.find((x) => x.type === type)?.value;
  return {
    date: part('year') + '-' + part('month') + '-' + part('day'),
    time: part('hour') + ':' + part('minute'),
  };
}
export function addDate(d: string, n: number) {
  const dt = new Date(d + 'T12:00:00Z');
  dt.setUTCDate(dt.getUTCDate() + n);
  return dt.toISOString().slice(0, 10);
}
export function dayLabel(d: string) {
  return new Date(d + 'T12:00:00Z').toLocaleDateString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  });
}
export function eventDate(e: (typeof events)[number]) {
  const { date, time } = nowInHouston();
  const t = (e.day - new Date(date + 'T12:00:00Z').getUTCDay() + 7) % 7;
  return addDate(date, t || (e.time <= time ? 7 : 0));
}
export type Inquiry = {
  id: string;
  subject: string;
  kind: 'Venue' | 'Event' | 'Talent' | 'Membership' | 'Application';
  guest: string;
  email: string;
  day: string;
  time: string;
  size: number;
  notes: string;
};
export type RecordRow = Inquiry & {
  offer?: TableOffer;
  checkedIn: number;
  referral: string;
  nyId: string;
  table: string;
  phone: string;
  stale: boolean;
  state: 'Sending' | 'Contacted' | 'Pending' | 'Accepted' | 'Declined' | 'Cancelled';
  created: number;
};
export type Night = {
  pass: Pass;
  tablePayments: boolean;
  referral: { code: string; visits: number; requests: number; confirmed: number } | null;
  registered: boolean;
  billing: { enabled: boolean; test: boolean; plan: string; status: string };
  name: string;
  email: string;
  mood: string;
  host: boolean;
  saved: string[];
  requests: RecordRow[];
  inbox: RecordRow[];
};
export const tables = [
  '01',
  '02',
  '03',
  '04',
  '05',
  '09',
  '10',
  '11',
  '12',
  '13',
  '14',
  '15',
  '16',
  '17',
  '18',
  '19',
  '20',
  '21',
  'T1',
  'T2',
  'T3',
];
export const seating = (t: string) =>
  t.startsWith('T')
    ? 'High top'
    : +t >= 9 && +t <= 11
      ? 'Stage'
      : (+t >= 12 && +t <= 13) || +t >= 20
        ? 'Tree lounge'
        : 'VIP';

// NY Social's evening seatings are unambiguous on both Houston clock-change days.
const houstonClock = new Intl.DateTimeFormat('en-US', {
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
  timeZone: 'America/Chicago',
});
export function tableStart(day: string, time: string) {
  const wall = Date.parse(day + 'T' + time + ':00Z');
  if (Number.isFinite(wall)) {
    for (const hours of [5, 6]) {
      const instant = wall + hours * 3600000;
      if (houstonClock.format(instant) === time) return instant;
    }
  }
  return NaN;
}
export const tableEnd = (time: string) =>
  clock(String((Number(time.slice(0, 2)) + 2) % 24).padStart(2, '0') + time.slice(2));
export const nyeDate = '2026-12-31';
export const lateTable = (id: string, day: string, time: string) =>
  id === 'ny-social' && day !== nyeDate && time >= '21:00';
export type Pass = {
  memberId: string;
  phone: string;
  birthDate: string;
  preference: string;
  photoUpdated: number;
  manual: boolean;
  complete: boolean;
};
export type TableOffer = {
  enabled: boolean;
  test: boolean;
  status: string;
  expiresAt: number;
  source: string;
  start: number;
  end: number;
  memberId?: string;
  showPhoto?: boolean;
  paid: boolean;
  canCheckIn: boolean;
};
