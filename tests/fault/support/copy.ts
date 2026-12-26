/**
 * The words the visitor sees, as the specs look for them: the hotel's copy table (sites/hotel/copy/en.json) and the
 * core's (packages/core/src/copy/en.json) as they are today. One place, so a reworded key is one edit here. Large-simple
 * and one-step use plain-words variants of some titles, so a title is a pattern, never one string.
 */
export const TITLE = {
  dates: /^(When do you arrive\?|Your arrival day|Your stay)$/, // lean asks dates, nights and guests on one screen (D-156)
  guests: /^(How many guests\?|Number of guests|Your stay)$/, // the guests are asked last on the stay screen ("Your stay", D-156)
  rooms: /(rooms? (is|are) free|free rooms?|^Your room)$/i, // lean lists the rooms on its room screen, "Your room" (D-156)
  room: /^Garden room$/,
  details: /^(Your details|Your full name|Your name|Your email)$/,
  review: /^Check your booking$/,
  booked: /^Room booked/,
} as const;

export const COPY = {
  problemHeading: 'There is a problem',
  primary: /^(Next|Continue|Show (free )?rooms|Check your booking)$/i,
  chooseRoom: /^Choose Garden room$/,
  roomRadio: /^Garden room/,
  hold: /^Hold this room$/,
  book: /^Book (this room|Garden room)$/,
  yesHold: /^Hold the room$/,
  yesBook: /^(Yes, book it|Yes, book|Yes)/,
  no: /^(Don't hold|No, go back|No)$/,
  teachBack: /how many nights/i,
  holdDialog: 'Hold this room?',
  bookDialog: 'Book this room?',
  checking: 'Checking whether this went through',
  notThrough: 'It did not go through.',
  stillUnknown: 'We could not check. Please contact the site.',
  reference: /SB-\d{4}/,
  holdWarning: /Your room is held for \d+ more minutes?\. Choose More time to keep it\./,
  holdEnded: 'Your hold on this room has ended.',
  moreTime: /^More time$/,
  working: 'Working on it',
  /** core copy `status.fail_open`: what the shell says when it puts the original page back (flow.md F-01). */
  failOpen: 'The personalised view could not be shown. This is the original page. If you were booking, check your booking before you try again.',
  failed: 'That did not work. You can try again or go back.',
  back: /^Back$/,
} as const;
