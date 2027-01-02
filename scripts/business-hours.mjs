/**
 * Canonical business hours, shared by every page generator.
 *
 * The hours appear in the footer's "Get in Touch" column, on the contact page,
 * and in the Local Business JSON-LD. This module is the single source of truth
 * so a future change lands everywhere at once.
 *
 * Standard hours: Mon-Fri 9 a.m.-6 p.m., Sat 10 a.m.-5 p.m., Sun closed.
 * After-hours emergency service is available 24/7 and is carried by the
 * separate emergency offer in the schema -- not by a Sunday
 * openingHoursSpecification, which would tell Google the business opens then.
 */

/** The openingHoursSpecification array for LocalBusiness-type schema nodes. */
export const OPENING_HOURS_SPEC = [
  {
    '@type': 'OpeningHoursSpecification',
    dayOfWeek: ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'],
    opens: '09:00',
    closes: '18:00'
  },
  {
    '@type': 'OpeningHoursSpecification',
    dayOfWeek: 'Saturday',
    opens: '10:00',
    closes: '17:00'
  }
];

/**
 * The footer's compact business-hours <li>, styled to match the phone, email
 * and location rows: same icon-column layout (w-4 icon + text) and the same
 * colour family. The clock glyph is already in the icon subset (the contact
 * page renders it), so no new icon reaches the font.
 */
export const FOOTER_HOURS_LI =
  '<li class="footer-hours flex flex-col md:flex-row items-center md:items-start justify-center md:justify-start gap-1.5 md:gap-3">' +
  '<i class="fas fa-clock text-amber-400 w-4 md:mt-1 text-center" aria-hidden="true"></i>' +
  '<span class="text-center md:text-left">Mon&ndash;Fri: 9:00 AM&ndash;6:00 PM<br>' +
  'Sat: 10:00 AM&ndash;5:00 PM<br>' +
  'Sun: Closed (24/7 Emergency Services Available)</span></li>';
