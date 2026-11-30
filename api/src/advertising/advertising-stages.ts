/**
 * The stages of an advertising support request - shared by AdvertisingService and the Management
 * task the request opens (agency-request-task/), so both name a stage the same way.
 *
 * สายอนุมัติตาม MKTG-MEMO: submit -> Marketing -> Agency Support -> CMO -> CEO -> Approved
 * then Running and Completed. Any manager may act at every one of them (AdvertisingService.isMgr).
 */
export const AD_CHAIN = ['marketing', 'agency_support', 'cmo', 'ceo'] as const;

export const AD_STAGE_LABEL: Record<string, string> = {
  draft: 'Draft', marketing: 'Marketing Manager review', agency_support: 'Agency Support review',
  cmo: 'CMO approval', ceo: 'CEO final approval', approved: 'Approved', rejected: 'Rejected',
  running: 'Running', completed: 'Completed',
};
