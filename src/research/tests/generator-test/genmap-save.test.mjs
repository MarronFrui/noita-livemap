// "My save" in the browser build (src/generator/viewer/genmap-save.mjs): the player's spell unlocks from a save folder the visitor picks —
// which files count as flags, which save wins when a pick holds several, the id a report is keyed by, what is remembered. No DOM, no
// game data. The loadPersistentFlags law it mirrors (save00/persistent/flags/<name>, one empty file per flag) is checked against the real
// reader below.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, test, expect } from "vitest";
import { MAX_FLAGS, SAVE_STORAGE_KEY, NO_FLAGS_TEXT, flagsFromPaths, saveId, serializeSave, parseStoredSave, describeSave } from "../../../generator/viewer/genmap-save.mjs";
import { loadPersistentFlags } from "../../../generator/lib/actions-table.mjs";

const files = (root, names, mid = "persistent/flags") => names.map((n) => `${root}/${mid}/${n}`);

describe("flagsFromPaths: the flag files of a picked folder", () => {
  test("the save folder itself (save00): every file directly in persistent/flags is a flag; the rest of the save is ignored", () => {
    const r = flagsFromPaths([
      ...files("save00", ["action_bomb", "action_acid_trail", "card_unlocked_x"]),
      "save00/world/world_state.xml", "save00/player.xml", "save00/persistent/bones_new/x.xml", "save00/persistent/orbs_new/orb_0", "save00/persistent/steam_autocloud.vdf",
    ]);
    expect(r).toEqual({ flags: ["action_acid_trail", "action_bomb", "card_unlocked_x"], folder: "save00", others: 0 });
  });
  test("the same flags from any level of the pick: persistent, flags, the Noita folder above the saves, backslash paths", () => {
    const flags = ["a", "b"];
    expect(flagsFromPaths(["persistent/flags/a", "persistent/flags/b", "persistent/bones_new/z"])).toMatchObject({ flags, folder: null });
    expect(flagsFromPaths(["flags/a", "flags/b"])).toMatchObject({ flags, folder: null });
    expect(flagsFromPaths(files("Nolla_Games_Noita/save00", flags))).toMatchObject({ flags, folder: "save00" });
    expect(flagsFromPaths(["save00\\persistent\\flags\\a", "save00\\persistent\\flags\\b"])).toMatchObject({ flags, folder: "save00" });
  });
  test("a `flags` folder that is not persistent/flags, a file nested deeper, a file named flags: none is an unlock flag", () => {
    expect(flagsFromPaths(["save00/world/flags/a", "save00/persistent/flags/sub/b", "save00/persistent/flags", "x/flags", "save00/flags/c"]).flags).toEqual([]);
    // ... while a bare `flags/<name>` is a flag: the visitor picked the flags folder itself (nothing above it to check)
    expect(flagsFromPaths(["flags/c"]).flags).toEqual(["c"]);
  });
  test("nothing to read: an empty pick, a folder without flags -> no flags (the page says so)", () => {
    expect(flagsFromPaths([])).toEqual({ flags: [], folder: null, others: 0 });
    expect(flagsFromPaths(["save00/player.xml", "save00/world/a.png"])).toEqual({ flags: [], folder: null, others: 0 });
    expect(NO_FLAGS_TEXT).toMatch(/save00/);
  });
  test("a pick that holds several saves reads save00 (the live save), else the one with the most flags; the others are counted", () => {
    const paths = [...files("Noita/save01", ["a", "b", "c", "d"]), ...files("Noita/save00", ["a", "b"]), ...files("Noita/save02", ["z"])];
    expect(flagsFromPaths(paths)).toEqual({ flags: ["a", "b"], folder: "save00", others: 2 });
    expect(flagsFromPaths(paths.filter((p) => !p.includes("save00")))).toEqual({ flags: ["a", "b", "c", "d"], folder: "save01", others: 1 });
  });
  test("duplicates collapse, names are sorted; a pick of absurd size is no flags folder", () => {
    expect(flagsFromPaths(files("save00", ["b", "a", "b"])).flags).toEqual(["a", "b"]);
    expect(flagsFromPaths(files("save00", Array.from({ length: MAX_FLAGS + 1 }, (_, i) => `f${i}`))).flags).toEqual([]);
  });
  test("it reads what the server's reader reads: a real save00/persistent/flags directory, listed as the browser lists a picked folder", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "save-"));
    try {
      const names = ["action_bomb", "card_unlocked_duplicate", "progress_ending0"];
      fs.mkdirSync(path.join(dir, "save00/persistent/flags"), { recursive: true });
      for (const n of names) fs.writeFileSync(path.join(dir, "save00/persistent/flags", n), "");
      fs.writeFileSync(path.join(dir, "save00/player.xml"), "<Entity/>");
      const listed = fs.readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => path.relative(dir, path.join(e.parentPath, e.name)).split(path.sep).join("/"));
      expect([...loadPersistentFlags(path.join(dir, "save00"))].sort()).toEqual(flagsFromPaths(listed).flags);
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });
});

describe("saveId: the key of a flag set", () => {
  test("same set -> same id whatever the order; a different set -> a different id; 8 hex digits", () => {
    expect(saveId(["b", "a", "c"])).toBe(saveId(["c", "a", "b"]));
    expect(saveId(["a", "b"])).not.toBe(saveId(["a", "b", "c"]));
    expect(saveId(["a", "b"])).not.toBe(saveId(["ab"])); // the separator matters
    expect(saveId(["a"])).toMatch(/^[0-9a-f]{8}$/);
  });
});

describe("what is remembered between visits", () => {
  test("a save round-trips through its stored form, sorted and de-duplicated", () => {
    const text = serializeSave({ flags: ["b", "a", "b"], folder: "save00" }, 1234);
    expect(JSON.parse(text)).toMatchObject({ v: 1, folder: "save00", at: 1234 });
    expect(parseStoredSave(text)).toEqual({ flags: ["a", "b"], folder: "save00" });
    expect(parseStoredSave(serializeSave({ flags: ["a"], folder: null }))).toEqual({ flags: ["a"], folder: null });
  });
  test("anything that is not a stored save is no save: nothing stored, garbage, another version, empty or non-string flags, too many", () => {
    for (const bad of [null, undefined, "", "{", "null", "[]", '{"v":2,"flags":["a"]}', '{"v":1,"flags":[]}', '{"v":1,"flags":[1]}', '{"v":1,"flags":[""]}', '{"v":1}', JSON.stringify({ v: 1, flags: Array.from({ length: MAX_FLAGS + 1 }, (_, i) => `f${i}`) })]) expect(parseStoredSave(bad), String(bad).slice(0, 30)).toBeNull();
    expect(SAVE_STORAGE_KEY).toMatch(/^noita-livemap:/);
  });
  test("the line under the selector says what is loaded, and that nothing leaves the browser", () => {
    expect(describeSave(null)).toMatch(/save00/);
    expect(describeSave({ flags: ["a", "b"], folder: "save00" }, { picked: true })).toBe("Loaded: 2 unlock flags from save00. Only the file names were read; nothing was uploaded.");
    expect(describeSave({ flags: ["a"], folder: null })).toMatch(/^Remembered: 1 unlock flags\./);
  });
});

describe("public/genmap.html: the picker (browser build only)", () => {
  const html = fs.readFileSync(new URL("../../../../public/genmap.html", import.meta.url), "utf8");
  test("a folder input + the buttons, hidden until the browser build shows them; the page imports the module", () => {
    expect(html).toMatch(/<input id="savepick" type="file" webkitdirectory multiple style="display:none" \/>/);
    expect(html).toMatch(/<div id="saverow">/);
    expect(html).toMatch(/id="loadsave"[^>]*>Load my save…<\/button>/);
    expect(html).toMatch(/import \{ SAVE_STORAGE_KEY, flagsFromPaths,[^}]*\} from "\.\/genmap-save\.mjs";/);
  });
  test("the browser build keeps the `my save` option (it used to remove it), shows the row, and hands the flags to the in-page generator", () => {
    expect(html).not.toMatch(/option\[value="save"\]'\)\?\.remove\(\)/);
    expect(html).toMatch(/\n\s+initSaveRow\(\);\n/);
    expect(html).toMatch(/browserGen\.setSaveFlags\(save\?\.flags \?\? null\)/);
    expect(html).toMatch(/saveRow\.style\.display = "flex"/);
  });
  test("choosing `my save` with no save asks for the folder instead (and the pick selects it); the server build keeps reading save00 itself", () => {
    expect(html).toMatch(/if \(browserGen && unlocksSel\.value === "save" && !save\) \{ unlocksSel\.value = lastUnlocks; savePick\.click\(\); return; \}/);
    expect(html).toMatch(/unlocksSel\.value = lastUnlocks = "save";/);
    expect(html).toMatch(/s\.saveFlags > 0 && !unlocksTouched && unlocksSel\.value !== "save"/); // the status poll defaults to a remembered save, as to the server's save00
  });
});
