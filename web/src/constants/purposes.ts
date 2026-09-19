// #routine-visit-redesign — extracted from AgencyMatrixPage.tsx's former local OFFICE_PURPOSES so
// the Agency Matrix Plan-cell dialog and the Routine Visit workflow's Plan stage share ONE
// authoritative Purpose-of-Visit list (the gap analysis found three independently-maintained,
// string-mismatched lists across Matrix/PlansPage/MyDayPage — this does not add a fourth one).
// Strings are preserved verbatim for data/history compatibility.
export const OFFICE_PURPOSES = [
  'Talk about how easy to close deal with us',
  'Offer cash bonus to the agent',
  'Offer cashback to the agency',
  'Review agency marketing materials',
  'Offer marketing materials (signs/stickers)',
  'Deliver Sales Kit / Brochure / Flyers',
  'Introduce new project',
  'Construction progress update',
  'Invite project orientation',
  'Invite Pre-sale Event',
  'Invite VIP Promotion',
  'Invite EIA Approval Event',
  'Invite Construction Completion Party',
  'Invite Project Grand Opening / Launch',
  'Create New Agency Agreement',
  'Renew Agency Agreement',
  'Meet Management for Special Offer',
  'Make Relationship and Check Business Situation',
];
