/**
 * Built with n8n (N8N_CONNECT_ENABLED, Work task 85): what the nodes a person pastes into n8n are called.
 * Apart from the nodes (./n8nNodes.ts), so a screen can name them without carrying them.
 */
export const N8N_NAMES = {
  /** Two nodes, after the step where someone signs up. */
  person: "New sign up",
  send: "Send to YouGrow",
  /** Two, for a step someone finished or a new answer about marketing email. */
  changed: "Something changed",
  update: "Update YouGrow",
  /** Three, for the people a product already has. No name ends in a number: n8n counts on from one when it names a second paste. */
  everyone: "Everyone",
  groups: "100 at a time",
  sendEveryone: "Send everyone to YouGrow",
  /** Two, after the step that deletes someone's account. */
  deleted: "Deleted person",
  remove: "Remove from YouGrow",
} as const;

/** What a person puts on a line in place of their own field, where a plain one won't do. The same in the guide and on the help page. */
export const N8N_LINES = {
  /** The email as the id, for a product that keeps none: typed two ways, it is still one person. */
  emailAsId: "{{ $json.email?.trim().toLowerCase() }}",
  /** A tick box or a list of n8n's own form, which gives what was picked: yes only for the words that say so. */
  formAnswer: "{{ $json['Tips by email']?.includes('Yes, email me tips') }}",
  /** A date kept as a number of milliseconds. */
  dateNumber: "{{ $json.created_at?.toDateTime().toISO() }}",
} as const;
