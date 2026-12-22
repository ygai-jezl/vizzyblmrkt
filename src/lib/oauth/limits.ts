/**
 * Sign in with YouGrow's numbers (website builder 9), plain data with no imports, so the routes,
 * the help pages (which render in the browser too) and the developer docs quote one source.
 */

/** The numbers sign in keeps to (the plan's build page, "Numbers the build fixes"). */
export const SIGN_IN_LIMITS = {
  /** A token to call with. */
  accessMs: 60 * 60_000,
  /** A connection whose refresh token goes unused this long ends. */
  refreshIdleMs: 30 * 24 * 60 * 60_000,
  /** A connection at most: the longest a key lasts. */
  connectionMs: 365 * 24 * 60 * 60_000,
  /** Two refreshes with one token this close together are a race, not a theft. */
  raceMs: 30_000,
  /** A one time code. Antigravity has its person paste the code back, so it isn't seconds. */
  codeMs: 10 * 60_000,
  /** An Allow page waiting for its click. */
  requestMs: 10 * 60_000,
  /** An app's own page: the most read, how long to wait, and how long it is kept. */
  appPageBytes: 5_000,
  appPageMs: 5_000,
  appPageKeepMs: 24 * 60 * 60_000,
  /** How long a read copy is stored, for when everyone's fresh reads are past their cap. */
  appPageStoreMs: 30 * 24 * 60 * 60_000,
  /** Apps' pages read fresh, by everyone, a minute and an hour: past them a kept copy of any age is used, else none. */
  appPageReadsMinute: 60,
  appPageReadsHour: 600,
  /** An app that registered itself and that nobody signed in with. */
  unusedAppMs: 24 * 60 * 60_000,
  /** Live connections, apart from the key caps. */
  perPerson: 20,
  perOrganisation: 200,
  /** Self registrations an hour from one address, and from everyone: an address can be made up. */
  registerHour: 20,
  registerAllHour: 500,
  /**
   * Token and revoke requests a minute from one address, and from everyone. Not one for each app:
   * an app id is public and shared by all its users, so anyone could fill its limit for them all.
   * An address is generous, since an app's own servers refresh for many people from a few.
   */
  tokenAddressMinute: 300,
  tokenAllMinute: 1200,
  /** Allow clicks a minute for one person. */
  allowMinute: 30,
  /** Sign in pages a minute from one address, and from everyone: an address can be made up. */
  authorizeMinute: 30,
  authorizeAllMinute: 600,
  /** Allow pages a minute opened by one signed in person. */
  allowPageMinute: 30,
  /** Return addresses one app may register. */
  redirectUris: 10,
  /** The longest return address, app id or app name kept. */
  uriChars: 600,
  nameChars: 60,
  /** The longest state an app may send; Google's account linking sends about 1.3 KB. */
  stateChars: 2048,
} as const;
