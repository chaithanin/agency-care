// LINE Official Account — single source of truth for the OA links.
// Bot basic ID comes from the LINE Developers console (Messaging API → Bot basic ID).
export const LINE_OA_BASIC_ID = '@104soqjt';

// Add-friend / open-chat deep link. Works on mobile (opens LINE) and desktop (web add-friend page).
export const LINE_OA_ADD_FRIEND_URL = `https://line.me/R/ti/p/${encodeURIComponent(LINE_OA_BASIC_ID)}`;
