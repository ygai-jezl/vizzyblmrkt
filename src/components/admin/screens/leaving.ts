import { SHOW_WORDS as W } from "@/lib/productScreens/words";

/** Whether to close on pictures that are only in this tab. Asks first when there are any. */
export const mayLeave = (waiting: number): boolean => !waiting || window.confirm(W.leave(waiting));
