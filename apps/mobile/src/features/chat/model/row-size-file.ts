import { File, Paths } from "expo-file-system";
import {
  createRowSizeMemory,
  type RowSizeMemory,
  restoreRowSizes,
  saveRowSizes,
} from "@/features/chat/model/row-size-memory";

// Row heights kept across launches, so the first opening after a launch starts every row at the
// height it was last measured at instead of the flat guess (row-size-memory). Lost or bad, the file
// only means rows start at the guess, as on a first install.

const FILE_NAME = "chat-row-sizes.json";
// Heights are written this long after the last change, not on every measure.
const SAVE_AFTER_MS = 1500;

let memory: RowSizeMemory | null = null;
let saveTimer: ReturnType<typeof setTimeout> | null = null;

export function rowSizeMemory(): RowSizeMemory {
  if (memory) return memory;
  memory = createRowSizeMemory();
  try {
    const file = new File(Paths.cache, FILE_NAME);
    if (file.exists) restoreRowSizes(memory, JSON.parse(file.textSync()));
  } catch {
    // Start from the guess.
  }
  return memory;
}

export function saveRowSizesSoon() {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    saveTimer = null;
    if (!memory) return;
    try {
      new File(Paths.cache, FILE_NAME).writeSync(JSON.stringify(saveRowSizes(memory)));
    } catch {
      // The next launch starts from the guess.
    }
  }, SAVE_AFTER_MS);
}
