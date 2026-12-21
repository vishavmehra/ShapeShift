// Keeps the booking pages' draft (and the receipt) in step with the hotel's holds and bookings.
// The pages and the assistant both call these after a successful action, so a room held in chat
// continues on the details page, and a booking made anywhere shows on the confirmation page.
export function pageSync({ draft, receipt, rooms, backend }) {
  const { termOf } = backend.helpers;
  return {
    /** args: {room, checkIn, nights, guests}; out: the hold. Gives back the previous hold, keeps the guest's details. */
    afterHold(args, out) {
      const previous = draft.get();
      if (previous?.holdId && previous.holdId !== out.holdId) backend.actions.release_hold({ holdId: previous.holdId });
      draft.set({
        ...args,
        holdId: out.holdId,
        expiresAt: out.expiresAt,
        guestName: previous?.guestName,
        guestEmail: previous?.guestEmail,
      });
    },
    afterRelease(holdId) {
      if (draft.get()?.holdId === holdId) draft.clear();
    },
    afterExtend(holdId, out) {
      const current = draft.get();
      if (current?.holdId === holdId) draft.set({ ...current, expiresAt: out.expiresAt });
    },
    /** args: {holdId, room, checkIn, nights, guests}; out: the booking. Clears the draft, which holds the guest's details. */
    afterBook({ holdId, ...stay }, out) {
      const cancellation = termOf(rooms.find((r) => r.id === stay.room).cancellation);
      receipt.set({ ...stay, bookingId: out.bookingId, total: out.total, cancellation });
      draft.clear();
    },
  };
}
