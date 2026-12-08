/**
 * The search and the filters above a list in a dialog: they stay in sight while the list scrolls under
 * them. The bar covers the padding of the dialog on three sides, or rows show through beside and above
 * it. Not on a phone, where it would take half of the screen.
 */
export const stickyTools = {
  position: { sm: 'sticky' }, top: { sm: -16 }, zIndex: 3, bgcolor: { sm: 'background.paper' },
  rowGap: 1.5, mt: -2, pt: 2, pb: 1.5, mx: { sm: -3 }, px: { sm: 3 }, borderBottom: { sm: '1px solid' }, borderColor: { sm: 'divider' },
} as const;
