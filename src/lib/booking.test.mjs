import test from 'node:test'
import assert from 'node:assert/strict'
import {
  DEFAULT_OPERATING_HOURS,
  normalizePhone,
  isValidNormalizedPhone,
  getWIBNow,
  getDayOfWeekKey,
  getAvailableDateRange,
  checkPublicDateAvailability,
  generateSlots,
  getSlotAvailability,
  buildWhatsAppMessage,
  buildWhatsAppUrl,
} from './booking.ts'

test('normalizePhone - unifies 08xx, +62 8xx, 6208xx, and 8xx to 628xx', () => {
  assert.equal(normalizePhone('0812-3456-7890'), '6281234567890')
  assert.equal(normalizePhone('+62 812 3456 7890'), '6281234567890')
  assert.equal(normalizePhone('6281234567890'), '6281234567890')
  assert.equal(normalizePhone('+62 0812-3456-7890'), '6281234567890')
  assert.equal(normalizePhone('81234567890'), '6281234567890')
  assert.equal(normalizePhone('   ---  '), '')
  assert.equal(isValidNormalizedPhone('08123456789'), true)
  assert.equal(isValidNormalizedPhone('0812'), false)
})

test('getWIBNow - handles UTC midnight boundary accurately in Asia/Jakarta (00:xx not 24:xx)', () => {
  // 2026-12-13 17:15:00 UTC == 2026-12-14 00:15:00 WIB
  const instant = new Date('2026-12-13T17:15:00.000Z')
  const wib = getWIBNow(instant)
  assert.equal(wib.today, '2026-12-14')
  assert.equal(wib.nowTime, '00:15')
})

test('getDayOfWeekKey & checkPublicDateAvailability - respects maxDaysAhead, weekly closed day, and special closed dates', () => {
  // 2026-12-13 is Sunday ('sun'), 2026-12-14 is Monday ('mon')
  assert.equal(getDayOfWeekKey('2026-12-13'), 'sun')
  assert.equal(getDayOfWeekKey('2026-12-14'), 'mon')

  const range = getAvailableDateRange('2026-12-13', 30)
  assert.equal(range.minDate, '2026-12-13')
  assert.equal(range.maxDate, '2027-01-12')

  // Past date
  assert.deepEqual(
    checkPublicDateAvailability({
      dateStr: '2026-12-12',
      serverToday: '2026-12-13',
      maxDaysAhead: 30,
      operatingHours: DEFAULT_OPERATING_HOURS,
      closedDates: [],
    }),
    { available: false, reason: 'past', dayKey: 'sat' },
  )

  // Weekly closed day (Sunday is_open = false in DEFAULT_OPERATING_HOURS)
  assert.deepEqual(
    checkPublicDateAvailability({
      dateStr: '2026-12-13',
      serverToday: '2026-12-13',
      maxDaysAhead: 30,
      operatingHours: DEFAULT_OPERATING_HOURS,
      closedDates: [],
    }),
    { available: false, reason: 'day_closed', dayKey: 'sun' },
  )

  // Special closed date on Monday 2026-12-14
  assert.deepEqual(
    checkPublicDateAvailability({
      dateStr: '2026-12-14',
      serverToday: '2026-12-13',
      maxDaysAhead: 30,
      operatingHours: DEFAULT_OPERATING_HOURS,
      closedDates: ['2026-12-14'],
    }),
    { available: false, reason: 'closed_date', dayKey: 'mon' },
  )

  // Out of maxDaysAhead window
  assert.deepEqual(
    checkPublicDateAvailability({
      dateStr: '2027-01-13',
      serverToday: '2026-12-13',
      maxDaysAhead: 30,
      operatingHours: DEFAULT_OPERATING_HOURS,
      closedDates: [],
    }),
    { available: false, reason: 'out_of_range', dayKey: 'wed' },
  )

  // Normal open Tuesday
  assert.deepEqual(
    checkPublicDateAvailability({
      dateStr: '2026-12-15',
      serverToday: '2026-12-13',
      maxDaysAhead: 30,
      operatingHours: DEFAULT_OPERATING_HOURS,
      closedDates: [],
    }),
    { available: true, dayKey: 'tue' },
  )
})

test('generateSlots & getSlotAvailability - marks past slots today and full quota slots unavailable', () => {
  const rawSlots = generateSlots('09:00', '13:00')
  assert.deepEqual(rawSlots, ['09:00', '10:00', '11:00', '12:00'])

  const availability = getSlotAvailability({
    dateStr: '2026-12-14',
    openTime: '09:00',
    closeTime: '13:00',
    isDayOpen: true,
    quota: 2,
    bookedSlots: [
      { slot_time: '10:00', booked_count: 1 },
      { slot_time: '11:00', booked_count: 2 },
    ],
    serverToday: '2026-12-14',
    serverNow: '09:30',
  })

  // 09:00 is past (09:00 <= 09:30)
  assert.equal(availability[0].slotTime, '09:00')
  assert.equal(availability[0].isPast, true)
  assert.equal(availability[0].available, false)

  // 10:00 has 1/2 booked -> remaining 1, available
  assert.equal(availability[1].slotTime, '10:00')
  assert.equal(availability[1].remaining, 1)
  assert.equal(availability[1].isFull, false)
  assert.equal(availability[1].available, true)

  // 11:00 has 2/2 booked -> full, unavailable
  assert.equal(availability[2].slotTime, '11:00')
  assert.equal(availability[2].remaining, 0)
  assert.equal(availability[2].isFull, true)
  assert.equal(availability[2].available, false)

  // 12:00 has 0/2 booked -> remaining 2, available
  assert.equal(availability[3].slotTime, '12:00')
  assert.equal(availability[3].remaining, 2)
  assert.equal(availability[3].available, true)
})

test('buildWhatsAppMessage & buildWhatsAppUrl - replaces placeholders safely and encodes special chars/emojis', () => {
  const msg = buildWhatsAppMessage({
    template: 'Halo {business_name} ✨\nNama: {customer_name}\nJadwal: {booking_date} @ {booking_time}\nMenu:\n{treatments}\nTotal: {total_estimate}',
    businessName: 'The Shine & Co.',
    customerName: 'Rina {treatments}',
    bookingDate: '2026-12-15',
    bookingTime: '13:00',
    treatments: [
      { name: 'Haircut & Styling', price: 150000, quantity: 1 },
      { name: 'Creambath', price: 100000, quantity: 2 },
    ],
  })

  // Customer name containing '{treatments}' must NOT recursively expand
  assert.ok(msg.includes('Nama: Rina {treatments}'))
  assert.ok(msg.includes('- Haircut & Styling\n- Creambath x2'))
  assert.ok(msg.includes('13:00 WIB'))

  const url = buildWhatsAppUrl('0855-7565-674', msg)
  assert.ok(url.startsWith('https://wa.me/628557565674?text='))
  const decoded = decodeURIComponent(url.split('?text=')[1])
  assert.equal(decoded, msg)
})
