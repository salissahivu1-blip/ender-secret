// Minecraft Text Adventure - fixed version
// Required HTML elements: an input with id="player-input" (or "input")
// and an output container with id="game-output" (or "output").
// The HP bar, boss timer and minimap are created automatically by createHUD().

let locations = [];
let items = [];
let locationNum = 10;
const MAPWIDTH = 4;

let input;
let output;

let huskDefeated = false;
let blacksmithQuestStarted = false;
let huskFightActive = false;
let dragonFightActive = false;
let dragonDefeated = false;
let huskDodgeCount = 0;
let expectedDodgeLetter = "";
let dodgeTimer = null;
let countdownInterval = null;
let playerHP = 100;
let visited = new Set();
let relicsFound = new Set();
let restedAt = new Set();
let blazeDefeated = false;
let swordLooting = false;
let flintSteelCrafted = false;
let activeBossKind = "husk";
const REQUIRED_EXPLORATION = 18;
const RELIC_SITES = {
  0: { name: "Mesa Sun Relic", description: "A warm golden shard etched with a sun symbol." },
  6: { name: "Mansion Moon Relic", description: "A cold silver shard hidden beneath an illager banner." },
  22: { name: "Vault Star Relic", description: "A star-shaped crystal sealed inside an ancient stronghold chest." }
};

// ==========================================
// AUDIO + CRITICAL HITS (all sounds are synthesised, no audio files needed)
// Music is original calm piano-style ambience, played only while exploring.
// Type MUSIC to turn it on/off.
// ==========================================
let audioCtx = null;
let musicBus = null;
let musicOn = false;
let musicVolume = 0.6;
let musicTimer = null;

const SCALE_BRIGHT = [0, 2, 4, 7, 9, 12, 14, 16];  // calm major pentatonic
const SCALE_DARK = [0, 3, 5, 7, 10, 12, 15];       // moodier minor pentatonic (stronghold area)

// A "critical" = finishing a round far faster than expected. Cosmetic only: no extra damage.
const CRIT_BASE_MS = 350;         // allowed time for a sequence round = base + perLetter * letters
const CRIT_PER_LETTER_MS = 250;
const CRIT_MASH_FRACTION = 0.65;  // mash round counts as a crit if done in under 65% of the time limit
let roundStartTime = 0;
let dragonMashLimit = 0;

function isFastSequence(elapsedMs, letterCount) {
  return elapsedMs < CRIT_BASE_MS + CRIT_PER_LETTER_MS * letterCount;
}

function midiToFreq(m) {
  return 440 * Math.pow(2, (m - 69) / 12);
}

// Browsers only allow sound after a key press or click, so this runs on the first one.
function initAudio() {
  if (audioCtx) {
    if (audioCtx.state === "suspended") audioCtx.resume();
    return;
  }
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return;

  audioCtx = new AC();

  // Soft echo so single notes ring out like a piano in a big quiet room.
  musicBus = audioCtx.createGain();
  musicBus.gain.value = musicVolume;
  const echo = audioCtx.createDelay(1.0);
  echo.delayTime.value = 0.42;
  const feedback = audioCtx.createGain();
  feedback.gain.value = 0.45;
  const tone = audioCtx.createBiquadFilter();
  tone.type = "lowpass";
  tone.frequency.value = 1800;

  musicBus.connect(audioCtx.destination);
  musicBus.connect(echo);
  echo.connect(tone);
  tone.connect(feedback);
  feedback.connect(echo);
  tone.connect(audioCtx.destination);

  startMusic();
}

function musicCanPlay() {
  return musicOn && audioCtx && audioCtx.state === "running" && !huskFightActive && !dragonFightActive;
}

function playNote(freq, volume) {
  const t = audioCtx.currentTime;
  const env = audioCtx.createGain();
  env.gain.setValueAtTime(0, t);
  env.gain.linearRampToValueAtTime(volume, t + 0.015);
  env.gain.exponentialRampToValueAtTime(0.0001, t + 3.2);
  env.connect(musicBus);

  [[1, 1], [2, 0.25], [3, 0.08]].forEach(([multiple, amount]) => {
    const osc = audioCtx.createOscillator();
    const level = audioCtx.createGain();
    osc.type = "sine";
    osc.frequency.value = freq * multiple;
    level.gain.value = amount;
    osc.connect(level);
    level.connect(env);
    osc.start(t);
    osc.stop(t + 3.3);
  });
}

// A short, slow phrase of 2-4 notes that wanders up and down the scale.
function playPhrase() {
  const dark = locationNum >= 16;
  const scale = dark ? SCALE_DARK : SCALE_BRIGHT;
  const root = dark ? 52 : 60;

  let index = Math.floor(Math.random() * scale.length);
  const count = 2 + Math.floor(Math.random() * 3);
  let delay = 0;

  for (let i = 0; i < count; i++) {
    const note = root + scale[index];
    setTimeout(() => {
      if (musicCanPlay()) playNote(midiToFreq(note), 0.09 + Math.random() * 0.05);
    }, delay);
    delay += 550 + Math.random() * 350;
    const step = (Math.random() < 0.5 ? -1 : 1) * (1 + Math.floor(Math.random() * 2));
    index = Math.max(0, Math.min(scale.length - 1, index + step));
  }
}

function startMusic() {
  clearTimeout(musicTimer);
  const tick = () => {
    if (musicCanPlay()) playPhrase();
    musicTimer = setTimeout(tick, 3500 + Math.random() * 5500);
  };
  musicTimer = setTimeout(tick, 700);
}

function setMusic(on) {
  musicOn = Boolean(on);
  if (musicOn) {
    initAudio();
    if (audioCtx && audioCtx.state === "suspended") audioCtx.resume();
  }
  const status = document.getElementById("music-status");
  if (status) status.textContent = musicOn ? "ON" : "OFF";
  const toggle = document.getElementById("music-toggle");
  if (toggle) toggle.textContent = musicOn ? "♫ Music: ON" : "♫ Music: OFF";
  if (output) outputText(musicOn ? "Music <b>on</b>." : "Music <b>off</b>.");
}

// Short, low "oof": a falling buzz plus a noise thump.
function playHurt() {
  if (!audioCtx) return;
  const t = audioCtx.currentTime;

  const osc = audioCtx.createOscillator();
  const oscGain = audioCtx.createGain();
  osc.type = "square";
  osc.frequency.setValueAtTime(260, t);
  osc.frequency.exponentialRampToValueAtTime(90, t + 0.22);
  oscGain.gain.setValueAtTime(0.22, t);
  oscGain.gain.exponentialRampToValueAtTime(0.001, t + 0.25);
  osc.connect(oscGain);
  oscGain.connect(audioCtx.destination);
  osc.start(t);
  osc.stop(t + 0.26);

  const length = Math.floor(audioCtx.sampleRate * 0.15);
  const buffer = audioCtx.createBuffer(1, length, audioCtx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < length; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / length);
  const noise = audioCtx.createBufferSource();
  noise.buffer = buffer;
  const filter = audioCtx.createBiquadFilter();
  filter.type = "bandpass";
  filter.frequency.value = 700;
  const noiseGain = audioCtx.createGain();
  noiseGain.gain.value = 0.35;
  noise.connect(filter);
  filter.connect(noiseGain);
  noiseGain.connect(audioCtx.destination);
  noise.start(t);
}

// Bright two-note "ting" for a critical hit.
function playCrit() {
  if (!audioCtx) return;
  const t = audioCtx.currentTime;
  [[880, 0], [1320, 0.07]].forEach(([freq, offset]) => {
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = "triangle";
    osc.frequency.value = freq;
    gain.gain.setValueAtTime(0.0001, t + offset);
    gain.gain.exponentialRampToValueAtTime(0.25, t + offset + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.001, t + offset + 0.35);
    osc.connect(gain);
    gain.connect(audioCtx.destination);
    osc.start(t + offset);
    osc.stop(t + offset + 0.4);
  });
}

// Cosmetic only: sound, message and a gold flash. The damage dealt is unchanged.
function announceCrit() {
  playCrit();
  outputText("<b>⚡ CRITICAL HIT!</b> <i>Lightning fast!</i>");

  const box = document.getElementById("timer-section");
  if (box) {
    box.style.borderColor = "#ffd700";
    box.style.boxShadow = "0 0 22px #ffd700";
    setTimeout(() => {
      box.style.borderColor = "#f39c12";
      box.style.boxShadow = "0 6px 18px rgba(0,0,0,0.65)";
    }, 450);
  }
}

function initGame() {
  locations = [
    { name: "Mesa Badlands", description: "Towering canyons of striped red, orange, and yellow terracotta rise above dry red sand and dead bushes, each layer of the cliffs a different shade of sunset. The air shimmers with heat and the only sound is the wind whistling through the narrow gorges. Abandoned mineshaft supports poke out of the rock face, wrapped in thick cobwebs, and a rusted rail winds off into the dark. Gold glints faintly in the canyon walls, but you have a bigger quest to think about.", exits: "ES" },
    { name: "Sand Temple", description: "A weathered sandstone pyramid half-buried in golden dunes, its four corners capped with faded orange terracotta. Inside, mysterious blue terracotta patterns surround a dark central shaft, and every footstep echoes off the cool stone walls. The floor feels hollow beneath your boots, as if something has been buried deep below. An uneasy hush hangs over the chamber, like the temple itself is holding its breath.", exits: "ESW" },
    { name: "Desert", description: "Endless rolling dunes of scorching sand stretch toward the horizon, dotted with tall green cacti and dry dead bushes. Heat haze wobbles in the distance and the sand is hot enough to feel through your boots. The occasional groan of a husk carries on the wind, a reminder that nothing out here is truly friendly. A lone bleached bone sticks out of a dune like a warning.", exits: "ESW" },
    { name: "Desert Oasis", description: "A crystal-clear pool of water shaded by lush sugar cane and green grass stands out in the middle of the blazing desert. After the endless sand, the cool air and the quiet trickle of water feel like a gift. Desert rabbits sip at the edge of the pool, and tiny ripples spread whenever a fish flicks its tail. This is the kind of place travellers talk about for years afterwards.", exits: "SW" },

    { name: "Desert Edge", description: "Sun-baked sand meets patches of dry dirt where desert rabbits dart between sandstone boulders. The dunes slowly flatten out here and the first scraps of grass push up through the cracked ground. Dead bushes rattle in the breeze, and somewhere ahead you can hear the steady clang of a hammer on an anvil. A worn path of trampled dirt leads toward civilisation.", exits: "NES" },
    { name: "Blacksmith", description: "A stone village forge glowing with molten lava behind iron bars, complete with an anvil, grindstone, and heavy iron chests. The air is thick with smoke and the heat makes your face tingle. Racks of iron tools hang from the walls and sparks drift up from the furnace like orange fireflies. The whole building hums with the sound of metal being shaped, even though the fires seem to be running low.", exits: "NESW" },
    { name: "Woodland Mansion", description: "A massive, shadowy dark-oak manor towering through dense trees, with flickering torches and eerie Illager banners hanging from the rafters. The windows are narrow and black, and every few moments a muffled grunt echoes from somewhere deep inside. Cracked cobblestone steps lead up to a pair of enormous double doors that you very much do not want to open. The forest around it is eerily silent, as if even the birds are afraid.", exits: "NESW" },
    { name: "Spruce Forest", description: "Towering spruce pines block out the sky above mossy podzol ground, where wolves prowl quietly through the ferns. Sweet berry bushes grow in the clearings and a thick carpet of needles muffles every step. Fog curls between the trunks and the air smells of damp wood and cold stone. Somewhere a long, low howl rises and falls, and something answers it.", exits: "NSW" },

    { name: "Savannah", description: "Golden acacia trees and tall dry grass stretch across warm, flat plateaus where llamas wander in small herds. The twisted trunks fork into flat-topped canopies that cast neat pools of shade on the dusty ground. A warm wind carries the smell of dry grass and the occasional dismissive snort of a llama. Far off, the horizon is a long flat line of orange and gold.", exits: "NE" },
    { name: "Riverbank", description: "A winding blue river cuts through clay and sand banks, teeming with salmon and bordered by swaying reeds. The water is clear enough to see the pebbles on the bottom, and silver fish flash past in the current. Soft orange clay lines the shore and the reeds whisper whenever the breeze picks up. It is the sort of spot where you could happily sit for an afternoon, if you did not have a dragon to slay.", exits: "NESW" },
    { name: "Plains", description: "Rolling hills of tall grass, dandelions, and red poppies stretch out under an open sky while sheep and cows graze peacefully nearby. Fluffy clouds drift lazily overhead and a single oak tree stands on a nearby rise, its leaves rustling softly. Well-trodden paths lead off in every direction and everything about this place feels safe. If things go badly in your adventure, this is where you will wake up again.", exits: "NESW" },
    { name: "Birch Forest", description: "Bright white-barked birch trees and patches of wild lily-of-the-valley fill a sunlit woodland clearing. Dappled light dances across the leaf litter, and bees buzz lazily between the flowers. The slender trunks stand so close together that the forest looks like a field of pale columns. It is peaceful here, and the air smells faintly sweet.", exits: "NSW" },

    { name: "Dark Forest", description: "Thick canopies of dark-oak trees and giant red mushrooms block out almost all daylight, making hostile mobs lurk in the shadows. The trunks are so wide and so close together that the forest feels like a maze of black pillars. Branches creak overhead and the air is damp and heavy with the smell of rotting leaves. Every rustle in the undergrowth makes you grip your sword a little tighter.", exits: "E" },
    { name: "Pillager Outpost", description: "A tall dark-oak and cobblestone watchtower flying ominous banners, surrounded by wooden target dummies and caged iron golems. Crossbow bolts are scattered across the trampled grass and the cages rattle faintly whenever the wind blows. The banners snap above you, and you can feel unseen eyes watching from the tower's arrow slits. Wisely, you decide not to hang around.", exits: "NEW" },
    { name: "Village", description: "Cobblestone paths wind between cosy oak-and-cobblestone cottages, wheat farms, and busy villagers trading beside a bell. Smoke curls from chimneys, farmers tend neat rows of carrots and wheat, and a cat naps on a sunny windowsill. The villagers shuffle past in their robes, muttering 'Hrmm' to each other. It is about as peaceful as a Minecraft settlement ever gets.", exits: "NESW" },
    { name: "Nether Wastes", description: "A jagged crimson landscape stretches beneath a blood-red sky. Lava seas glow between blackstone ridges, ash drifts through the air, and distant ghasts cry across the abyss. A ruined portal stands at the edge of a basalt shelf. Blazes circle a fortress-like tower nearby. You can only enter this realm after lighting the portal with Flint and Steel.", exits: "NW" },

    { name: "Stronghold Entrance", description: "Cracked, mossy stone bricks descend deep underground where iron-barred torches flicker against damp cavern walls. A cold draught drifts up the stairwell and the sound of dripping water echoes from far below. Cobwebs stretch across the corners, and some of the bricks look suspiciously like they are watching you. The deeper you go, the more it feels like the whole structure is slowly closing around you.", exits: "ES" },
    { name: "Stronghold Corridor", description: "A winding subterranean stone-brick hallway lined with rusted iron doors, cobwebs, and the faint scuttling of silverfish. Torches burn at uneven intervals, throwing long shadows that twitch whenever you move. Some of the bricks are mossy and cracked, and every so often one wiggles slightly, as if something is nesting inside. The air is stale, cold, and very, very quiet.", exits: "ESW" },
    { name: "Library", description: "Towering oak bookshelves draped in cobwebs rise two storeys high around an ornate lectern and flickering chandeliers. Dust hangs in the amber light and the shelves are crammed with books nobody has touched in centuries. A spiral staircase leads up to a creaking balcony, and the whole room smells of old paper and candle smoke. If any place in the stronghold holds secrets, it is this one.", exits: "NESW" },
    { name: "Enchanting Room", description: "An obsidian enchanting table floats an open glowing book in the center of a ring of bookshelves, surrounded by floating runes. Strange glyphs drift through the air like glowing snowflakes and the whole room hums with a low, magical energy. Shelves packed with enchanted tomes curve around the table, and a faint purple glow dances across the walls. You feel slightly smarter just by standing here.", exits: "SW" },

    { name: "Eye Room", description: "A grand underground chamber suspended above a bubbling pool of bright lava, housing an ancient End Portal frame. Twelve stone frames form a ring around the hole in the floor, each with an empty socket waiting for an eye. A fierce orange glow from the lava below lights the whole chamber, and silverfish skitter around the edges. The portal can only activate when you carry the Eyes Of Ender.", exits: "NE" },
    { name: "Stronghold Hall", description: "Pillared stone-brick arches support a vaulted ceiling above a dried-up stone fountain deep within the stronghold. Cracked stone tiles stretch across the floor, and moss climbs every column like a slow green tide. The ceiling disappears into darkness, and your footsteps echo through the hall as if somebody else is walking beside you. Long ago, this must have been the grandest room in the entire stronghold.", exits: "NEW" },
    { name: "Stronghold Vault", description: "A heavily fortified stone-brick storeroom lined with iron bars, ancient chests, and torches guarding forgotten treasures. Rusted chains hang from the ceiling and the chests are covered in a thick layer of dust, most of them long since looted. Pale torchlight flickers across the bars, and carved stone shelves still hold a few cracked clay pots. Whatever once lived here has left nothing behind but silence and dust.", exits: "NEW" },
    { name: "Underground Ravine", description: "A deep, jagged fissure cuts through dark deepslate rock where glowing lava falls illuminate veins of diamond and iron ore. Seams of black coal ore streak the walls, and the air is hot and smells of sulphur. Water drips from stalactites into dark pools far below, and every echo of your footsteps seems to come back from three directions at once. This is the kind of place a miner dreams about, if they can stay alive long enough to enjoy it.", exits: "NW" }
  ];

  // Build exits from the grid itself so the game map always matches the minimap:
  // every room connects to each neighbour shown beside/above/below it.
  const mapRows = Math.ceil(locations.length / MAPWIDTH);
  locations.forEach((loc, i) => {
    const row = Math.floor(i / MAPWIDTH);
    const col = i % MAPWIDTH;
    let exits = "";
    if (row > 0) exits += "N";
    if (col < MAPWIDTH - 1) exits += "E";
    if (row < mapRows - 1) exits += "S";
    if (col > 0) exits += "W";
    loc.exits = exits;
  });

  items = [
    {
      name: "Ancient Book",
      description: "A leather-bound tome covered in silver dust. Inside is a riddle:\n\n'Where golden dunes bury sandstone walls,\nBeneath the floor where the desert wind calls,\nTravel far NORTH-WEST where the pyramids stand,\nThe Eyes of Ender lie buried in sand.'",
      location: 18
    },
    {
      name: "Eyes Of Ender",
      description: "A strange-looking eye pulsing with purple ender energy.",
      location: 1
    },
    {
      name: "Diamond Sword",
      description: "A gleaming enchanted diamond blade forged in the Blacksmith's lava pit.",
      location: -2
    },
    {
      name: "Coal",
      description: "A chunk of high-grade black coal mined from the deep ravine—perfect for a Blacksmith's furnace.",
      location: 23
    },
    { name: "Ender Pearls", description: "Three shimmering pearls dropped by the Desert Husk Guardian. Their teleportation magic can power a rare enchantment.", location: -2 },
    { name: "Flint", description: "A sharp piece of flint found among the gravel on the Riverbank.", location: 9 },
    { name: "Iron Ingot", description: "A refined iron ingot recovered from an ore cache in the Underground Ravine.", location: 23 },
    { name: "Flint and Steel", description: "A sturdy striker forged by the Blacksmith. It can ignite the ruined Nether portal.", location: -2 },
    { name: "Blaze Rod", description: "A blazing rod taken from a defeated Nether Blaze. It pulses with intense heat.", location: -2 }
  ];

  locationNum = 10;
  playerHP = 100;
  huskDefeated = false;
  blacksmithQuestStarted = false;
  huskFightActive = false;
  dragonFightActive = false;
  dragonDefeated = false;
  huskDodgeCount = 0;
  visited = new Set([locationNum]);
  relicsFound = new Set();
  restedAt = new Set();
  blazeDefeated = false;
  swordLooting = false;
  flintSteelCrafted = false;
  activeBossKind = "husk";
  clearTimeout(dodgeTimer);
  clearInterval(countdownInterval);
  clearTimeout(roundPauseTimer);
  bossLocked = false;
  sequenceIndex = 0;
  dragonHP = 100;
  dragonPhase = 1;
  dragonRound = 0;
  dragonStage = "idle";
  lastCommand = "";
  repeatCount = 0;

  input = document.getElementById("player-input") || document.getElementById("input");
  output = document.getElementById("game-output") || document.getElementById("output");

  if (!input || !output) {
    console.error("Game setup error: add an input (#player-input or #input) and output container (#game-output or #output) to your HTML.");
    return;
  }

  input.removeEventListener("keydown", checkInput);
  input.addEventListener("keydown", checkInput);

  // Boss fights read single key presses straight from the keyboard (no Enter needed).
  document.removeEventListener("keydown", bossKeyListener);
  document.addEventListener("keydown", bossKeyListener);

  // Browsers only allow sound after the player does something, so start audio on the first key or click.
  document.addEventListener("keydown", initAudio);
  document.addEventListener("click", initAudio);

  createHUD();
  outputText("<b>⛏️ MINECRAFT TEXT ADVENTURE</b> — type <b>HELP</b> at any time to see how to play.");
  showLocation();
  updateHUD();
  input.focus();
}

function outputText(txt) {
  if (!output) return;
  const newPara = document.createElement("p");
  newPara.innerHTML = txt;
  output.appendChild(newPara);
  newPara.scrollIntoView({ block: "nearest" });
}

function checkInput(event) {
  if (event.key !== "Enter") return;

  const command = input.value;
  input.value = "";
  if (!command.trim()) return;

  outputText("&gt; " + escapeHTML(command));
  parser(command);
  updateHUD();
}

function escapeHTML(value) {
  return String(value).replace(/[&<>"']/g, character => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[character]);
}

// ==========================================
// EASTER EGGS
// ==========================================

// Repeating the same (non-movement) command three or more times gets a reaction.
let lastCommand = "";
let repeatCount = 0;

const repeatLines = [
  "<i>You have done that three times now. The answer has not changed.</i>",
  "<i>A nearby villager gives you a long look. <b>'Hrmm.'</b></i>",
  "<i>Even the chickens are judging you.</i>",
  "<b>[Advancement made: Broken Record]</b> <i>Say the same thing 6 times in a row.</i>",
  "<i>Steve stares at the screen. The screen stares back.</i>",
  "<i>Somewhere, a Redstone clock ticks. You are that clock.</i>"
];

function trackRepeat(cleanCommand) {
  // Walking in a straight line is normal, so movement never counts as repeating.
  if (/^(GO )?(N|S|E|W|NORTH|SOUTH|EAST|WEST)$/.test(cleanCommand)) {
    lastCommand = "";
    repeatCount = 0;
    return 0;
  }

  if (cleanCommand === lastCommand) {
    repeatCount++;
  } else {
    lastCommand = cleanCommand;
    repeatCount = 1;
  }
  return repeatCount;
}

function repeatReaction(count) {
  outputText(repeatLines[(count - 3) % repeatLines.length]);
}

const easterEggs = {};

function addEgg(phrases, response) {
  phrases.forEach(phrase => { easterEggs[phrase] = response; });
}

// The game will not let you quit this easily (kept light and silly, like classic text adventures).
addEgg(
  ["KILL YOURSELF", "KILL SELF", "KILL MYSELF", "KILL ME", "SUICIDE", "DIE"],
  "<i>Steve stares at you, then slowly shakes his blocky head.</i> <b>Nope.</b> There is a dragon to beat and a Blacksmith waiting on his coal. The game is not ending that way, so try something else!"
);
addEgg(["/KILL"], "<b>Unknown or incomplete command.</b> <i>(You do not have permission to use that. Cheats are off.)</i>");

// Zork and Colossal Cave classics
addEgg(["XYZZY"], "A hollow voice says <b>&quot;Fool.&quot;</b> Nearby, a villager mutters <i>&quot;Hrmm.&quot;</i>");
addEgg(["PLUGH"], "Nothing happens. A cave spider looks at you with pity.");

// Minecraft jokes
addEgg(["DANCE"], "You bust out the floss. A nearby chicken is so impressed that it lays an egg.");
addEgg(["JUMP"], "You jump. Nothing happens, except your hunger bar drops by a tiny amount.");
addEgg(["FLY"], "You flap your arms wildly. You are not in Creative mode.");
addEgg(["SLEEP", "GO TO SLEEP"], "You can't sleep without a bed, and the phantoms are already circling. Maybe slay a dragon instead?");
addEgg(["SING"], "You hum a little tune. Somewhere, a note block answers back, slightly out of key.");
addEgg(["HELLO", "HI", "HEY"], "Somewhere a villager replies: <i>&quot;Hrmm.&quot;</i>");
addEgg(["TNT"], "You do not have any TNT. This is probably for the best.");
addEgg(["CREEPER"], "<i>Ssssss...</i> Nothing explodes. <b>Yet.</b>");
addEgg(["DIG DOWN", "DIG STRAIGHT DOWN", "DIG"], "<b>NEVER dig straight down!</b> Every miner knows that. You stay above ground, safe from lava.");
addEgg(["PUNCH TREE", "PUNCH A TREE", "CHOP TREE"], "You punch the tree for a full minute. You gain nothing but sore knuckles and a feeling of deep nostalgia.");
addEgg(["HEROBRINE", "SAY HEROBRINE"], "The forest goes completely silent. Two white eyes watch you from between the trees. Then they are gone. <i>You really should not have said that.</i>");
addEgg(["NETHER", "GO TO THE NETHER"], () => flintSteelCrafted ? "The Nether portal is ready. Travel to the Nether Wastes!" : "The Nether awaits. Find Flint at the Riverbank and an Iron Ingot in the Underground Ravine, then craft Flint and Steel at the Blacksmith.");
addEgg(["CHEAT", "GODMODE", "IDDQD"], "Cheats are off. <i>(Nice try.)</i>");
addEgg(["PLAY MINECRAFT"], "You are already playing Minecraft. It is like Inception, but with more cows.");

// Location-specific secrets
addEgg(["EAT"], () => locationNum === 10
  ? "You are not carrying any food. Nearby, a cow looks <b>extremely</b> nervous."
  : "You are not carrying any food. Your stomach growls in protest.");
addEgg(["SWIM"], () => [3, 9].includes(locationNum)
  ? "You dive in and paddle around. A salmon bumps into you, looking confused."
  : "There is no water here to swim in.");
addEgg(["DRINK", "DRINK WATER"], () => [3, 9].includes(locationNum)
  ? "You scoop up some water and take a sip. It is cool, clear, and delicious."
  : "There is nothing to drink here.");
addEgg(["FISH", "GO FISHING"], () => locationNum === 9
  ? "You do not have a rod, but a salmon leaps out of the river and slaps you in the face. Fair enough."
  : "There is nowhere to fish here.");
addEgg(["PET WOLF", "TAME WOLF", "PET DOG"], () => locationNum === 7
  ? "A wolf eyes you suspiciously. You need <b>bones</b> to tame it, and you do not have any. It lets you scratch behind one ear before wandering off."
  : "There are no wolves here.");
addEgg(["RIDE LLAMA", "PET LLAMA"], () => locationNum === 8
  ? "The llama spits right in your face. <i>-0 HP, -100 dignity.</i>"
  : "There are no llamas here.");
addEgg(["RING BELL"], () => locationNum === 14
  ? "<b>DONG!</b> The bell rings across the village. Every villager sprints into a house and slams the door. Then, slowly, they all peek back out."
  : "There is no bell here.");
addEgg(["OPEN CHEST", "OPEN CHESTS"], () => (locationNum === 5 || locationNum === 22)
  ? "You open the chest. It contains a single stick. Better than nothing."
  : "There is no chest here.");
addEgg(["ENCHANT", "ENCHANT SWORD"], () => locationNum === 19
  ? "The book flutters open and glows... then fizzles. <i>You do not have enough experience levels.</i>"
  : "You need an enchanting table for that.");

function parser(cmd) {
  const cleanCommand = cmd.trim().toUpperCase().replace(/\s+/g, " ").replace(/[!.]+$/, "");
  if (!cleanCommand) return;

  if (huskFightActive || dragonFightActive) {
    outputText("<b>Don't type a command — just hit the letter keys as they pop up!</b>");
    return;
  }

  const repeats = trackRepeat(cleanCommand);
  runCommand(cleanCommand);
  if (repeats >= 3) repeatReaction(repeats);
}

// Runs one cleaned-up (upper-case, trimmed) command.
function runCommand(cleanCommand) {
  // Easter eggs get first pick of the command.
  if (Object.prototype.hasOwnProperty.call(easterEggs, cleanCommand)) {
    const egg = easterEggs[cleanCommand];
    outputText(typeof egg === "function" ? egg() : egg);
    return;
  }

  if (cleanCommand === "HACK INTO THE MAINFRAME") {
    outputText("You attempt to hack the mainframe...<br><br>A creeper appears behind you.<br><br><b>Do you think I am dumb?</b>");
    return;
  }

  const commandWords = cleanCommand.split(" ");
  let commandHandled = false;

  if (commandWords.length === 1) {
    const word = commandWords[0];

    if (["ATTACK", "FIGHT", "KILL"].includes(word)) {
      startCurrentBossFight();
      commandHandled = true;
    } else {
      commandHandled = oneWordCommands(word);
    }
  } else {
    // First word is the verb, everything else is the target (so "TAKE EYES OF ENDER" works).
    commandHandled = twoWordCommands(commandWords[0], commandWords.slice(1).join(" "));
  }

  if (!commandHandled) outputText("I don't know that command.");
}

function oneWordCommands(commandWord) {
  const movement = {
    NORTH: "N", N: "N",
    SOUTH: "S", S: "S",
    EAST: "E", E: "E",
    WEST: "W", W: "W"
  };

  if (movement[commandWord]) {
    movePlayer(movement[commandWord]);
    return true;
  }

  switch (commandWord) {
    case "LOOK":
    case "L":
      showLocation();
      return true;
    case "INVENTORY":
    case "INV":
    case "I":
      showInventory();
      return true;
    case "TAKE":
    case "GET":
      takeItem("");
      return true;
    case "GIVE":
      giveItem("COAL");
      return true;
    case "QUEST":
    case "QUESTS":
    case "Q":
      showQuests();
      return true;
    case "MUSIC":
      setMusic(!musicOn);
      return true;
    case "SEARCH":
    case "SCOUT":
      searchLocation();
      return true;
    case "REST":
    case "SLEEP":
      restPlayer();
      return true;
    case "MAP":
      outputText("Your minimap is in the top-right corner. Explore new rooms to reveal progress.");
      return true;
    case "HELP":
    case "H":
    case "?":
      showHelp();
      return true;
    default:
      return false;
  }
}

function twoWordCommands(firstWord, secondWord) {
  switch (firstWord) {
    case "GO":
      return oneWordCommands(secondWord);
    case "MUSIC":
      if (secondWord !== "ON" && secondWord !== "OFF") return false;
      setMusic(secondWord === "ON");
      return true;
    case "SEARCH":
    case "SCOUT":
      searchLocation();
      return true;
    case "TAKE":
    case "GET":
    case "MINE":
      takeItem(secondWord);
      return true;
    case "EXAMINE":
    case "READ":
    case "INSPECT":
      examineItem(secondWord);
      return true;
    case "GIVE":
    case "USE":
      giveItem(secondWord);
      return true;
    case "CRAFT":
      craftItem(secondWord);
      return true;
    case "ENCHANT":
      enchantSword(secondWord);
      return true;
    case "ATTACK":
    case "KILL":
    case "FIGHT":
    case "SLAY":
      if (["HUSK", "GUARDIAN", "MOB", "BLAZE", "DRAGON", "ENDER"].some(name => secondWord.includes(name))) {
        startCurrentBossFight();
      } else {
        outputText("There is no " + escapeHTML(secondWord) + " to attack here.");
      }
      return true;
    default:
      return false;
  }
}

function movePlayer(direction) {
  const currentLocation = locations[locationNum];
  if (!currentLocation.exits.includes(direction)) {
    outputText("You can't go that way.");
    return;
  }

  let destination = locationNum;
  if (direction === "N") destination -= MAPWIDTH;
  if (direction === "S") destination += MAPWIDTH;
  if (direction === "E") destination += 1;
  if (direction === "W") destination -= 1;
  if (destination === 15 && !flintSteelCrafted) {
    outputText("A ruined portal blocks the way to the Nether. Find Flint on the Riverbank and an Iron Ingot in the Underground Ravine, then ask the Blacksmith to CRAFT FLINT AND STEEL.");
    return;
  }
  locationNum = destination;
  visited.add(locationNum);
  showLocation();
  updateHUD();
}

function showLocation() {
  const currentLocation = locations[locationNum];
  if (!currentLocation) {
    outputText("ERROR: location " + locationNum + " does not exist. Check the map exits.");
    return;
  }

  outputText("<b>" + currentLocation.name + "</b>");
  outputText(currentLocation.description.replace(/\n/g, "<br>"));

  if (locationNum === 5 && items[2].location === -2) {
    if (!blacksmithQuestStarted) {
      blacksmithQuestStarted = true;
      outputText("<br><b>Villager Blacksmith:</b> <i>'Hey adventurer! My furnace has gone completely cold. Bring me some <b>Coal</b> from the Underground Ravine and I will forge you a <b>Diamond Sword</b>!'</i>");
      outputText("<b>[NEW QUEST: Forge Fuel — Find Coal in the Underground Ravine. Type Q to view quests.]</b>");
    } else if (items[3].location === -1) {
      outputText("<b>Villager Blacksmith:</b> 'You found the Coal! Type <b>GIVE COAL</b> so I can forge your sword.'");
    } else {
      outputText("<b>Villager Blacksmith:</b> 'I still need Coal from the Underground Ravine.'");
    }
  }

  if (locationNum === 1 && !huskDefeated) {
    outputText("<b>WARNING:</b> A fierce <b>Desert Husk Guardian</b> protects the Eyes of Ender! Type <b>ATTACK</b> to begin the letter-dodging challenge.");
  }

  if (locationNum === 19) {
    if (!swordLooting) outputText("The enchanting table can add <b>Looting</b> to your Diamond Sword. Type <b>ENCHANT LOOTING</b> here. It requires your Diamond Sword and 2 Ender Pearls.");
    else outputText("Your Diamond Sword glows purple: <b>Looting I</b> is active. Blazes in the Nether can now be defeated.");
  }

  if (locationNum === 15) {
    if (!blazeDefeated) outputText("<b>NETHER FORTRESS:</b> Blazes swirl above the fortress bridge. You need a Diamond Sword enchanted with <b>Looting</b>. Type <b>ATTACK BLAZE</b> to fight.");
    else outputText("The fortress is quiet. The Blaze Rod is yours; return to the Eye Room when your other objectives are complete.");
  }

  if (locationNum === 20) {
    if (items[1].location === -1 && !dragonDefeated) {
      outputText("<b>THE END PORTAL IS ACTIVE!</b> The Ender Dragon appears. Type <b>ATTACK</b> to begin the final battle.");
    } else if (items[1].location !== -1) {
      outputText("The End Portal is dormant. You need the <b>Eyes Of Ender</b> from the Sand Temple.");
    } else {
      outputText("The End is peaceful. You have defeated the Ender Dragon!");
    }
  }

  for (const item of items) {
    if (item.location === locationNum) {
      outputText("You see: <b>" + item.name + "</b> (Type <b>TAKE " + item.name.toUpperCase() + "</b> to pick it up.)");
    }
  }

  outputText("You can go " + currentLocation.exits.split("").join(", "));
}

function examineItem(itemWord) {
  const foundItem = items.find(item =>
    item.name.toUpperCase().includes(itemWord) &&
    (item.location === -1 || item.location === locationNum)
  );

  if (!foundItem) {
    outputText("You don't have or see any " + escapeHTML(itemWord) + " to examine.");
    return;
  }

  outputText("<b>" + foundItem.name + ":</b><br>" + foundItem.description.replace(/\n/g, "<br>"));
}

function takeItem(itemWord) {
  const foundItem = items.find(item =>
    (itemWord === "" || item.name.toUpperCase().includes(itemWord)) &&
    item.location === locationNum
  );

  if (!foundItem) {
    outputText("There is nothing here to take.");
    return;
  }

  if (foundItem.name === "Coal" && !blacksmithQuestStarted) {
    outputText("You see Coal in the ravine, but visit the Blacksmith first to start the quest.");
    return;
  }

  if (foundItem.name === "Eyes Of Ender" && !huskDefeated) {
    outputText("<b>DANGER!</b> The Desert Husk Guardian blocks the altar. Defeat it first (type <b>ATTACK</b>).");
    return;
  }
  if (foundItem.name === "Flint and Steel" && !flintSteelCrafted) {
    outputText("The Blacksmith must craft this for you. Bring Flint and an Iron Ingot to the Blacksmith and type CRAFT FLINT AND STEEL.");
    return;
  }
  foundItem.location = -1;
  outputText("You picked up the <b>" + foundItem.name + "</b>!");
}

function giveItem(itemWord) {
  if (locationNum !== 5 || !itemWord.startsWith("COAL")) {
    outputText("You can't give " + escapeHTML(itemWord) + " here.");
    return;
  }

  if (items[2].location === -1) {
    outputText("The Blacksmith has already given you the <b>Diamond Sword</b>.");
    return;
  }

  if (items[3].location !== -1) {
    outputText("You don't have any Coal yet. Find it in the <b>Underground Ravine</b>.");
    return;
  }

  items[3].location = -2;
  items[2].location = -1;
  outputText("<b>QUEST COMPLETE!</b> You give the Coal to the Blacksmith. The forge roars to life and he rewards you with a <b>Diamond Sword</b>!");
  updateHUD();
}

function craftItem(itemWord) {
  if (!itemWord.includes("FLINT") || !itemWord.includes("STEEL")) {
    outputText("You can craft Flint and Steel at the Blacksmith. Try CRAFT FLINT AND STEEL.");
    return;
  }
  if (locationNum !== 5) {
    outputText("You need the Blacksmith's forge to craft Flint and Steel.");
    return;
  }
  const flint = items.find(item => item.name === "Flint");
  const iron = items.find(item => item.name === "Iron Ingot");
  if (!flint || flint.location !== -1 || !iron || iron.location !== -1) {
    outputText("Missing materials: bring <b>Flint</b> from the Riverbank and an <b>Iron Ingot</b> from the Underground Ravine.");
    return;
  }
  flint.location = -2;
  iron.location = -2;
  const tool = items.find(item => item.name === "Flint and Steel");
  tool.location = -1;
  flintSteelCrafted = true;
  outputText("<b>CRAFTING COMPLETE!</b> The Blacksmith combines your Flint and Iron Ingot into <b>Flint and Steel</b>. The Nether portal can now be entered.");
  updateHUD();
}

function enchantSword(itemWord) {
  if (!itemWord.includes("LOOTING")) {
    outputText("The enchanting table offers one enchantment for now: <b>ENCHANT LOOTING</b>.");
    return;
  }
  if (locationNum !== 19) {
    outputText("You must be inside the <b>Enchanting Room</b> to enchant your sword.");
    return;
  }
  if (!items.some(item => item.name === "Diamond Sword" && item.location === -1)) {
    outputText("You need your Diamond Sword before enchanting it.");
    return;
  }
  if (swordLooting) {
    outputText("Your Diamond Sword already has <b>Looting I</b>.");
    return;
  }
  const pearls = items.find(item => item.name === "Ender Pearls");
  if (!pearls || pearls.location !== -1) {
    outputText("The enchantment needs <b>2 Ender Pearls</b> from the Desert Husk Guardian. Defeat it and TAKE ENDER PEARLS first.");
    return;
  }
  pearls.location = -2;
  swordLooting = true;
  outputText("<b>ENCHANTMENT SUCCESSFUL!</b> Two Ender Pearls dissolve into purple sparks. Your Diamond Sword gains <b>LOOTING I</b> — now you can damage the Nether Blazes!");
  updateHUD();
}

function searchLocation() {
  const site = RELIC_SITES[locationNum];
  if (site) {
    if (relicsFound.has(locationNum)) {
      outputText("You search carefully, but this place has already given up its relic.");
    } else {
      relicsFound.add(locationNum);
      items.push({ name: site.name, description: site.description, location: -1 });
      outputText(`<b>SECRET FOUND!</b> You uncover the <b>${site.name}</b>. ${site.description}`);
      outputText(`<b>Ancient Relics: ${relicsFound.size}/3</b>`);
    }
    updateHUD();
    return;
  }
  const clues = {
    1: "The temple floor has scrape marks. The guardian must be protecting something.",
    5: "The blacksmith mentions three old relics: one in the badlands, one in the mansion, and one in the vault.",
    13: "You find a pillager patrol log. It warns that the stronghold vault contains a star-shaped crystal.",
    18: "A note in the library reads: 'Sun, Moon, Star — unite the three to awaken the End.'",
    19: "The enchanting table hums when you mention the three relics.",
    22: "A faint star-shaped glimmer shines between the vault's ancient chests. Try SEARCH again."
  };
  outputText(clues[locationNum] || "You search the area thoroughly, but find only dust, footprints and ordinary blocks.");
}

function restPlayer() {
  const safePlaces = [3, 9, 14, 15, 10];
  if (!safePlaces.includes(locationNum)) {
    outputText("This place is too dangerous to rest. Find the Oasis, Riverbank, Village or Plains.");
    return;
  }
  if (restedAt.has(locationNum)) {
    outputText("You have already rested at this safe place. Find another shelter to recover more health.");
    return;
  }
  if (playerHP >= 100) {
    outputText("You are already at full health.");
    return;
  }
  const before = playerHP;
  playerHP = Math.min(100, playerHP + 35);
  restedAt.add(locationNum);
  outputText(`<b>You rest at ${locations[locationNum].name}.</b> You recover ${playerHP - before} HP. (${playerHP}/100)`);
  updateHUD();
}

function showInventory() {
  outputText("<b>--- INVENTORY ---</b>");
  const inventory = items.filter(item => item.location === -1);

  if (inventory.length === 0) {
    outputText("Your inventory is empty.");
  } else {
    inventory.forEach(item => outputText("- " + item.name));
  }
}

function showHelp() {
  outputText(`<span style="display:block; font-size:12px; line-height:1.35;">
<b>HELP</b><br>
<b>Goal:</b> forge the Diamond Sword, defeat the Husk, collect the Eyes, find all 3 Ancient Relics, explore 18 locations, then defeat the Ender Dragon.<br>
<b>Move:</b> N, S, E, W<br>
<b>Commands:</b> N/S/E/W, LOOK, SEARCH, REST, TAKE &lt;item&gt;, READ &lt;item&gt;, GIVE COAL, INVENTORY, QUEST, ATTACK, MUSIC, CRAFT FLINT AND STEEL, ENCHANT LOOTING, ATTACK BLAZE<br>
<b>Bosses:</b> no typing or Enter, just hit the letters as they appear. Mistakes and timeouts cost 34 HP. At 0 HP you respawn at the Plains. Finish a round super fast for a ⚡ crit (just for show).<br>
<b>Stuck?</b> Type Q. Silly commands may have secrets.
</span>`);
}

function showQuests() {
  outputText("<b>=== QUESTS ===</b>");

  if (!blacksmithQuestStarted) {
    outputText("- Visit the Blacksmith to start the <b>Forge Fuel</b> quest.");
  } else if (items[2].location === -1) {
    outputText("- <b>Forge Fuel:</b> COMPLETE — Diamond Sword obtained.");
  } else {
    outputText("- <b>Forge Fuel:</b> Find Coal in the Underground Ravine and give it to the Blacksmith.");
  }

  outputText(`- <b>Ancient Relics:</b> ${relicsFound.size}/3 found. Search the Mesa Badlands, Woodland Mansion and Stronghold Vault.`);
  outputText(`- <b>World Explorer:</b> ${visited.size}/${REQUIRED_EXPLORATION} unique locations visited.`);
  outputText(`- <b>Nether Preparation:</b> ${flintSteelCrafted ? "Flint and Steel crafted" : "Find Flint at Riverbank and Iron Ingot in Underground Ravine; craft at Blacksmith"}.`);
  outputText(`- <b>Looting Enchantment:</b> ${swordLooting ? "Diamond Sword enchanted" : "Defeat Husk, collect Ender Pearls, then ENCHANT LOOTING in Enchanting Room"}.`);
  outputText(`- <b>Nether Blazes:</b> ${blazeDefeated ? "Defeated — Blaze Rod collected" : "Enter Nether Wastes and defeat the Blazes to obtain a Blaze Rod"}.`);

  if (!huskDefeated) {
    outputText("- <b>The Ender Secret:</b> Read the Ancient Book in the Library, then defeat the Desert Husk Guardian.");
  } else if (items[1].location !== -1) {
    outputText("- <b>The Ender Secret:</b> Guardian defeated. Collect the Eyes Of Ender in the Sand Temple.");
  } else {
    outputText("- <b>The Ender Secret:</b> COMPLETE — Eyes Of Ender obtained.");
    outputText(dragonDefeated ? "- <b>Ender Dragon:</b> COMPLETE — the End is saved!" : "- <b>Ender Dragon:</b> Find all 3 Ancient Relics, explore 18 locations, then defeat the final boss.");
  }
}


// ==========================================
// BOSS FIGHT SYSTEM
// ==========================================

function startCurrentBossFight() {
  if (locationNum === 1) {
    startHuskFight();
  } else if (locationNum === 15) {
    startBlazeFight();
  } else if (locationNum === 20) {
    startDragonFight();
  } else {
    outputText("There is nothing to attack here.");
  }
}

function startHuskFight() {
  if (huskDefeated) {
    outputText("The Desert Husk Guardian has already been defeated! Type TAKE EYES to collect your reward.");
    return;
  }

  const hasDiamondSword = items.some(
    item => item.name === "Diamond Sword" && item.location === -1
  );

  if (!hasDiamondSword) {
    outputText("<b>The Desert Husk Guardian towers over the Sand Temple!</b>");
    outputText("Your fists are useless against its armour! Complete the Blacksmith's Coal quest and obtain the Diamond Sword first.");
    return;
  }

  activeBossKind = "husk";
  huskFightActive = true;
  dragonFightActive = false;
  huskDodgeCount = 0;

  outputText("<br><b>⚔️ DESERT HUSK GUARDIAN — HARD MODE!</b>");
  outputText("You draw your Diamond Sword. The Husk prepares to attack!");
  outputText("<b>WARNING:</b> Every mistake or timeout costs 34 HP. Three mistakes will kill you!");
  outputText("Survive all FOUR rounds to defeat the Guardian!");
  outputText("<b>Hit each letter key as it pops up, in order — no Enter needed!</b> Hit it and it turns green.");

  triggerNextDodge();
}

function startBlazeFight() {
  if (blazeDefeated) {
    outputText("The Nether fortress is clear. You have already claimed its Blaze Rod.");
    return;
  }
  if (!flintSteelCrafted) {
    outputText("The Nether portal is not lit. Craft Flint and Steel at the Blacksmith first.");
    return;
  }
  if (!swordLooting) {
    outputText("Your sword lacks <b>Looting</b>. Return to the Enchanting Room and type ENCHANT LOOTING before challenging the Blazes.");
    return;
  }
  activeBossKind = "blaze";
  huskFightActive = true;
  dragonFightActive = false;
  huskDodgeCount = 0;
  outputText("<br><b>🔥 NETHER FORTRESS — BLAZE SWARM!</b>");
  outputText("Your Looting-enchanted Diamond Sword crackles with purple energy. Survive FOUR extreme rounds of the Blaze attack!");
  outputText("Every mistake or timeout costs 34 HP. Hit each letter in order!");
  triggerNextDodge();
}

function startDragonFight() {
  if (items[1].location !== -1) {
    outputText("The End Portal is inactive. Find the Eyes Of Ender first.");
    return;
  }

  if (dragonDefeated) {
    outputText("The Ender Dragon has already been defeated!");
    return;
  }

  if (items[2].location !== -1) {
    outputText("You need your Diamond Sword before challenging the Ender Dragon.");
    return;
  }
  if (!items.some(item => item.name === "Blaze Rod" && item.location === -1)) {
    outputText("The End Portal needs a charged Blaze Rod. Defeat the Nether Blazes and TAKE BLAZE ROD before entering the Eye Room.");
    return;
  }
  if (relicsFound.size < 3) {
    outputText(`<b>THE END PORTAL REJECTS YOU!</b> The portal needs all three Ancient Relics. You have ${relicsFound.size}/3. Search the Mesa Badlands, Woodland Mansion and Stronghold Vault.`);
    return;
  }
  if (visited.size < REQUIRED_EXPLORATION) {
    outputText(`<b>THE STRONGHOLD REMAINS DORMANT!</b> Explore ${REQUIRED_EXPLORATION} different locations first. Progress: ${visited.size}/${REQUIRED_EXPLORATION}.`);
    return;
  }

  huskFightActive = false;
  dragonFightActive = true;
  huskDodgeCount = 0;

  dragonHP = DRAGON_MAX_HP;
  dragonPhase = 1;
  dragonRound = 0;
  dragonStage = "idle";
  bossLocked = false;

  outputText("<br><b>🐉 FINAL BOSS: ENDER DRAGON!</b>");
  outputText("The dragon has its own health bar and TWO phases:");
  outputText("<b>Phase 1 — MEMORY:</b> letters flash up, then vanish. Hit them from memory!");
  outputText("<b>Phase 2 — MASH:</b> the dragon perches. Spam the key to charge your sword!");
  outputText("A mistake or running out of time costs you 34 HP, but the dragon keeps its damage — only dying resets the fight.");

  showDragonHUD(true);
  updateDragonHUD();
  dragonNextAttack();
}

// Random letter combination generator
function generateRandomLetters(count) {
  const letters = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
  let result = "";

  for (let i = 0; i < count; i++) {
    result += letters[Math.floor(Math.random() * letters.length)];
  }

  return result;
}

// ---- Key-press skill check state ----
let bossTiles = [];
let sequenceIndex = 0;   // which letter of the current round the player must hit next
let bossLocked = false;  // true during the short pause between rounds
let roundPauseTimer = null;

// Global key listener: only does anything while a boss fight is active.
function bossKeyListener(event) {
  if (!huskFightActive && !dragonFightActive) return;
  if (event.ctrlKey || event.metaKey || event.altKey) return;
  if (event.key.length !== 1 || !/[a-z]/i.test(event.key)) return;

  event.preventDefault();       // keep the letter out of the text box
  if (event.repeat) return;     // holding a key down doesn't count as extra hits
  const letter = event.key.toUpperCase();
  if (dragonFightActive) handleDragonKey(letter);
  else handleBossKey(letter);
}

// Builds one separate tile per letter. They pop in one after another.
function buildBossTiles(letters) {
  const comboDisplay = document.getElementById("combo-display");
  bossTiles = [];
  if (!comboDisplay) return;

  comboDisplay.innerHTML = "";
  comboDisplay.style.display = "flex";
  comboDisplay.style.justifyContent = "center";
  comboDisplay.style.gap = "8px";
  comboDisplay.style.letterSpacing = "0";

  letters.split("").forEach((character, i) => {
    const tile = document.createElement("div");
    tile.innerText = character;
    tile.style.cssText = `
      width: 42px;
      height: 48px;
      display: flex;
      align-items: center;
      justify-content: center;
      font-size: 24px;
      font-weight: bold;
      border-radius: 6px;
      box-sizing: border-box;
      animation: bossPop 0.2s ease-out ${i * 80}ms both;
    `;
    comboDisplay.appendChild(tile);
    bossTiles.push(tile);
  });

  refreshBossTiles();
}

// Green = already hit, orange outline = hit this next, grey = still waiting.
function refreshBossTiles() {
  bossTiles.forEach((tile, i) => {
    if (i < sequenceIndex) {
      tile.style.background = "#2ecc71";
      tile.style.color = "#000";
      tile.style.border = "2px solid #fff";
    } else if (i === sequenceIndex) {
      tile.style.background = "#2d2d2d";
      tile.style.color = "#fff";
      tile.style.border = "2px solid #f39c12";
    } else {
      tile.style.background = "#2d2d2d";
      tile.style.color = "#bbb";
      tile.style.border = "2px solid #666";
    }
  });
}

function hideBossTimerSoon(ms) {
  setTimeout(() => {
    if (huskFightActive || dragonFightActive) return;
    const timerSection = document.getElementById("timer-section");
    if (timerSection) timerSection.style.display = "none";
  }, ms);
}

// Starts the next boss round (shared by Husk and Dragon).
function triggerNextDodge() {
  clearTimeout(dodgeTimer);
  clearInterval(countdownInterval);
  clearTimeout(roundPauseTimer);

  if (input) input.value = "";
  setTimerLabel("BOSS ATTACK TIMER");

  const fightingDragon = dragonFightActive;

  // Husk gets progressively harder.
  const huskTimes = [4200, 3400, 2700, 2100];
  const huskLengths = [2, 3, 4, 5];

  // Dragon challenge is separate.
  const dragonTimes = [3500, 3000, 2500];
  const dragonLengths = [1, 2, 3];

  const round = huskDodgeCount;
  const timeLimit = fightingDragon ? dragonTimes[round] : huskTimes[round];
  const comboLength = fightingDragon ? dragonLengths[round] : huskLengths[round];

  if (timeLimit === undefined || comboLength === undefined) return;

  expectedDodgeLetter = generateRandomLetters(comboLength);
  sequenceIndex = 0;
  bossLocked = false;
  roundStartTime = performance.now();

  let timeLeft = timeLimit;

  const timerSection = document.getElementById("timer-section");
  const timerText = document.getElementById("timer-text");
  const timerFill = document.getElementById("timer-fill");

  const bossName = fightingDragon ? "ENDER DRAGON" : "HUSK BOSS";

  if (timerSection) timerSection.style.display = "block";
  if (timerText) timerText.innerText = (timeLimit / 1000).toFixed(1);
  if (timerFill) {
    timerFill.style.width = "100%";
    timerFill.style.background = "#f39c12";
  }

  buildBossTiles(expectedDodgeLetter);

  const totalRounds = fightingDragon ? 3 : 4;

  outputText(`<b>⚔️ ${bossName} — ROUND ${round + 1}/${totalRounds}</b>`);
  outputText(`Hit the <b>${comboLength}</b> letter${comboLength > 1 ? "s" : ""} in order! You have <b>${(timeLimit / 1000).toFixed(1)} seconds!</b>`);

  // Update countdown every 50 milliseconds.
  countdownInterval = setInterval(() => {
    timeLeft -= 50;

    if (timerText) timerText.innerText = Math.max(0, timeLeft / 1000).toFixed(1);

    const percentage = Math.max(0, (timeLeft / timeLimit) * 100);

    if (timerFill) {
      timerFill.style.width = percentage + "%";
      timerFill.style.background = percentage < 35 ? "#e74c3c" : "#f39c12";
    }
  }, 50);

  // Timeout penalty.
  dodgeTimer = setTimeout(() => {
    if (!huskFightActive && !dragonFightActive) return;

    clearInterval(countdownInterval);
    if (timerSection) timerSection.style.display = "none";

    huskFightActive = false;
    dragonFightActive = false;
    huskDodgeCount = 0;

    damagePlayer("TOO SLOW! The boss hit you because your timer expired.");
  }, timeLimit);
}

// Called for every letter key press during a boss fight.
function handleBossKey(letter) {
  if (bossLocked) return;

  const fightingDragon = dragonFightActive;
  const needed = expectedDodgeLetter[sequenceIndex];

  if (letter === needed) {
    // Correct key: that tile goes green.
    sequenceIndex++;
    refreshBossTiles();

    if (sequenceIndex < expectedDodgeLetter.length) return; // more letters to hit this round

    // Whole round cleared.
    clearTimeout(dodgeTimer);
    clearInterval(countdownInterval);
    const crit = isFastSequence(performance.now() - roundStartTime, expectedDodgeLetter.length);
    huskDodgeCount++;

    const totalRounds = fightingDragon ? 3 : 4;

    if (huskDodgeCount < totalRounds) {
      bossLocked = true; // short pause so the player sees the green tiles
      outputText(`<b>💥 PERFECT! (${huskDodgeCount}/${totalRounds})</b>`);
      if (crit) announceCrit();

      if (fightingDragon) {
        outputText("You dodge the dragon's attack and strike back!");
      } else {
        outputText("You dodge the Husk and slash it with your Diamond Sword! The Husk attacks faster!");
      }

      roundPauseTimer = setTimeout(() => {
        if (huskFightActive || dragonFightActive) triggerNextDodge();
      }, 450);
    } else {
      // Boss defeated!
      if (crit) announceCrit();
      huskFightActive = false;
      dragonFightActive = false;
      huskDodgeCount = 0;
      hideBossTimerSoon(700);

      if (fightingDragon) {
        dragonDefeated = true;
        outputText("<br><b>🏆 THE ENDER DRAGON HAS BEEN DEFEATED!</b>");
        outputText("The End is saved! YOU COMPLETED THE GAME!");
      } else if (activeBossKind === "blaze") {
        blazeDefeated = true;
        const rod = items.find(item => item.name === "Blaze Rod");
        if (rod) rod.location = locationNum;
        outputText("<br><b>🏆 THE NETHER BLAZES HAVE BEEN DEFEATED!</b>");
        outputText("Your Looting sword tears through the final Blaze. A <b>Blaze Rod</b> drops onto the fortress bridge — type TAKE BLAZE ROD.");
      } else {
        huskDefeated = true;
        const pearls = items.find(item => item.name === "Ender Pearls");
        if (pearls) pearls.location = locationNum;
        outputText("<br><b>🏆 THE DESERT HUSK GUARDIAN HAS BEEN DEFEATED!</b>");
        outputText("Your Diamond Sword delivers the final blow. The Husk crumbles into sand!");
        outputText("<b>QUEST COMPLETE!</b> The Husk dropped <b>Ender Pearls</b>! Type <b>TAKE ENDER PEARLS</b>. The Eyes of Ender remain at the altar — type TAKE EYES.");
      }
    }
  } else {
    // Wrong key: flash the tile red and take a hit.
    clearTimeout(dodgeTimer);
    clearInterval(countdownInterval);
    bossLocked = true;

    if (bossTiles[sequenceIndex]) {
      bossTiles[sequenceIndex].style.background = "#e74c3c";
      bossTiles[sequenceIndex].style.border = "2px solid #fff";
    }

    huskFightActive = false;
    dragonFightActive = false;
    huskDodgeCount = 0;
    hideBossTimerSoon(600);

    damagePlayer(`WRONG KEY! You pressed ${letter} but needed ${needed}.`);
  }

  updateHUD();
}

// ==========================================
// ENDER DRAGON: health bar + 2 phases
//   Phase 1 = MEMORY (letters flash, then vanish)
//   Phase 2 = MASH   (spam the key to charge your sword)
// ==========================================

const DRAGON_MAX_HP = 104;
const DRAGON_HIT = 13;            // 8 successful attacks defeat the dragon
const DRAGON_ROUNDS_PER_PHASE = 4;

let dragonHP = 100;
let dragonPhase = 1;              // 1 = memory, 2 = mash
let dragonRound = 0;              // 0..2 inside the current phase
let dragonStage = "idle";         // "show" | "recall" | "mash" | "idle"
let dragonSequence = "";
let dragonMashCount = 0;
let dragonMashTarget = 0;
let dragonMashLabel = null;

function setTimerLabel(text) {
  const label = document.getElementById("timer-label");
  if (label) label.innerText = text;
}

function showDragonHUD(visible) {
  const box = document.getElementById("dragon-hud");
  if (box) box.style.display = visible ? "block" : "none";
}

function hideDragonHudSoon(ms) {
  setTimeout(() => {
    if (!dragonFightActive) showDragonHUD(false);
  }, ms);
}

function updateDragonHUD() {
  const fill = document.getElementById("dragon-hp-fill");
  const text = document.getElementById("dragon-hp-text");
  const phase = document.getElementById("dragon-phase-text");

  if (fill) fill.style.width = Math.max(0, (dragonHP / DRAGON_MAX_HP) * 100) + "%";
  if (text) text.innerText = dragonHP + "/" + DRAGON_MAX_HP;
  if (phase) phase.innerText = dragonPhase === 1 ? "PHASE 1 — MEMORY" : "PHASE 2 — MASH";
}

// Generic countdown bar used by every dragon stage.
function startDragonTimer(ms, color, onDone) {
  clearTimeout(dodgeTimer);
  clearInterval(countdownInterval);

  let timeLeft = ms;

  const timerSection = document.getElementById("timer-section");
  const timerText = document.getElementById("timer-text");
  const timerFill = document.getElementById("timer-fill");

  if (timerSection) timerSection.style.display = "block";
  if (timerText) timerText.innerText = (ms / 1000).toFixed(1);
  if (timerFill) {
    timerFill.style.width = "100%";
    timerFill.style.background = color;
  }

  countdownInterval = setInterval(() => {
    timeLeft -= 50;
    if (timerText) timerText.innerText = Math.max(0, timeLeft / 1000).toFixed(1);

    const percentage = Math.max(0, (timeLeft / ms) * 100);
    if (timerFill) {
      timerFill.style.width = percentage + "%";
      timerFill.style.background = percentage < 35 ? "#e74c3c" : color;
    }
  }, 50);

  dodgeTimer = setTimeout(() => {
    clearInterval(countdownInterval);
    if (!dragonFightActive) return;
    onDone();
  }, ms);
}

function dragonNextAttack() {
  clearTimeout(dodgeTimer);
  clearInterval(countdownInterval);
  updateDragonHUD();

  if (dragonPhase === 1) startMemoryRound();
  else startMashRound();
}

// ---------- PHASE 1: MEMORY ----------
function startMemoryRound() {
  const lengths = [4, 5, 6, 7];
  const showTimes = [1700, 1900, 2100, 2300];
  const recallTimes = [5600, 6200, 6800, 7400];
  const r = dragonRound;

  dragonSequence = generateRandomLetters(lengths[r]);
  expectedDodgeLetter = dragonSequence;
  sequenceIndex = 0;
  bossLocked = false;
  dragonStage = "show";
  if (input) input.value = "";

  buildBossTiles(dragonSequence);
  setTimerLabel("MEMORISE");

  outputText(`<b>🐉 ENDER DRAGON — MEMORY ATTACK ${r + 1}/${DRAGON_ROUNDS_PER_PHASE}</b>`);
  outputText(`Memorise the <b>${lengths[r]}</b> letters — they are about to vanish!`);

  startDragonTimer(showTimes[r], "#3498db", () => {
    // Hide the letters and let the player answer from memory.
    dragonStage = "recall";
    roundStartTime = performance.now();
    bossTiles.forEach(tile => { tile.innerText = "?"; });
    refreshBossTiles();
    setTimerLabel("HIT THEM FROM MEMORY");
    outputText("<b>The letters vanish! Hit them from memory, in order!</b>");

    startDragonTimer(recallTimes[r], "#f39c12", () => {
      dragonFail("TOO SLOW! You forgot the letters and the dragon's breath burns you.");
    });
  });
}

// ---------- PHASE 2: MASH ----------
function startMashRound() {
  const targets = [16, 20, 24, 28];
  const times = [3800, 4200, 4600, 5000];
  const r = dragonRound;

  dragonSequence = generateRandomLetters(1);
  dragonMashCount = 0;
  dragonMashTarget = targets[r];
  dragonMashLimit = times[r];
  roundStartTime = performance.now();
  sequenceIndex = 0;
  bossLocked = false;
  dragonStage = "mash";
  if (input) input.value = "";

  buildBossTiles(dragonSequence);

  const comboDisplay = document.getElementById("combo-display");
  if (bossTiles[0]) {
    bossTiles[0].style.width = "64px";
    bossTiles[0].style.height = "64px";
    bossTiles[0].style.fontSize = "34px";
  }
  dragonMashLabel = document.createElement("div");
  dragonMashLabel.style.cssText = "display:flex; align-items:center; min-width:70px; font-size:20px; font-weight:bold; color:#fff;";
  if (comboDisplay) comboDisplay.appendChild(dragonMashLabel);
  updateMashDisplay();

  setTimerLabel("MASH!");

  outputText(`<b>🐉 ENDER DRAGON — MASH ATTACK ${r + 1}/${DRAGON_ROUNDS_PER_PHASE}</b>`);
  outputText(`Spam <b>${dragonSequence}</b> as fast as you can! <b>${targets[r]}</b> presses in <b>${(times[r] / 1000).toFixed(1)}s</b> (a wrong key costs you 2 presses).`);

  startDragonTimer(times[r], "#9b59b6", () => {
    dragonFail("TOO SLOW! The dragon's tail sweeps you away before your sword is charged.");
  });
}

// The big key fills up with green as you mash it.
function updateMashDisplay() {
  const pct = Math.min(100, Math.round((dragonMashCount / dragonMashTarget) * 100));
  const tile = bossTiles[0];

  if (tile) {
    tile.style.background = `linear-gradient(to top, #2ecc71 ${pct}%, #2d2d2d ${pct}%)`;
    tile.style.color = pct >= 50 ? "#000" : "#fff";
    tile.style.border = "2px solid #f39c12";
  }
  if (dragonMashLabel) dragonMashLabel.innerText = dragonMashCount + "/" + dragonMashTarget;
}

// ---------- KEY HANDLING ----------
function handleDragonKey(letter) {
  if (bossLocked) return;

  if (dragonStage === "recall") {
    const needed = dragonSequence[sequenceIndex];

    if (letter === needed) {
      bossTiles[sequenceIndex].innerText = needed; // reveal it, it goes green
      sequenceIndex++;
      refreshBossTiles();

      if (sequenceIndex >= dragonSequence.length) {
        dragonRoundCleared("You dodge the dragon's breath and strike back!",
          isFastSequence(performance.now() - roundStartTime, dragonSequence.length));
      }
    } else {
      if (bossTiles[sequenceIndex]) {
        bossTiles[sequenceIndex].innerText = needed; // show what it should have been
        bossTiles[sequenceIndex].style.background = "#e74c3c";
        bossTiles[sequenceIndex].style.border = "2px solid #fff";
      }
      dragonFail(`WRONG KEY! You pressed ${letter} but the letter was ${needed}.`);
    }
  } else if (dragonStage === "mash") {
    if (letter === dragonSequence) {
      dragonMashCount++;
      updateMashDisplay();

      if (dragonMashCount >= dragonMashTarget) {
        dragonRoundCleared("Your sword is fully charged — you slam it into the dragon!",
          performance.now() - roundStartTime < dragonMashLimit * CRIT_MASH_FRACTION);
      }
    } else {
      dragonMashCount = Math.max(0, dragonMashCount - 2);
      updateMashDisplay();
    }
  }
  // While the letters are still showing ("show" stage), key presses are ignored.

  updateHUD();
}

// ---------- ROUND RESULTS ----------
function dragonRoundCleared(message, crit) {
  clearTimeout(dodgeTimer);
  clearInterval(countdownInterval);
  bossLocked = true;
  dragonStage = "idle";

  dragonHP = Math.max(0, dragonHP - DRAGON_HIT);
  updateDragonHUD();

  outputText(`<b>💥 DIRECT HIT!</b> ${message}`);
  if (crit) announceCrit();
  outputText(`<b>Ender Dragon HP: ${dragonHP}/${DRAGON_MAX_HP}</b>`);

  dragonRound++;

  if (dragonRound >= DRAGON_ROUNDS_PER_PHASE) {
    if (dragonPhase === 1) {
      dragonPhase = 2;
      dragonRound = 0;
      updateDragonHUD();
      outputText("<br><b>🐉 THE DRAGON CRASHES DOWN ONTO THE END PORTAL!</b>");
      outputText("<b>PHASE 2 — MASH:</b> it is perched and vulnerable. Charge your sword by spamming the key!");
    } else {
      dragonVictory();
      return;
    }
  }

  roundPauseTimer = setTimeout(() => {
    if (dragonFightActive) dragonNextAttack();
  }, 700);
}

// Mistake or timeout: the player is hit, the dragon keeps its damage, the attack is retried.
function dragonFail(reason) {
  clearTimeout(dodgeTimer);
  clearInterval(countdownInterval);
  bossLocked = true;
  dragonStage = "idle";

  if (dragonHitPlayer(reason)) {
    outputText(`The dragon circles back for another attack... <b>Ender Dragon HP: ${dragonHP}/${DRAGON_MAX_HP}</b>`);

    roundPauseTimer = setTimeout(() => {
      if (dragonFightActive) dragonNextAttack();
    }, 1400);
  }

  updateHUD();
}

// Returns true if the player survived. If they die, the whole fight resets.
function dragonHitPlayer(reason) {
  const damage = 34;

  if (playerHP - damage <= 0) {
    endDragonFight();
    damagePlayer(reason); // handles the death message and respawn
    return false;
  }

  playHurt();
  playerHP -= damage;
  outputText(`<br><b>💔 THE DRAGON HIT YOU! -${damage} HP!</b>`);
  outputText(reason);
  outputText(`<b>You have ${playerHP}/100 HP remaining.</b>`);
  updateHUD();
  return true;
}

function endDragonFight() {
  clearTimeout(dodgeTimer);
  clearInterval(countdownInterval);
  clearTimeout(roundPauseTimer);

  dragonFightActive = false;
  dragonStage = "idle";
  dragonHP = DRAGON_MAX_HP;
  dragonPhase = 1;
  dragonRound = 0;
  bossLocked = false;

  const timerSection = document.getElementById("timer-section");
  if (timerSection) timerSection.style.display = "none";
  showDragonHUD(false);
}

function dragonVictory() {
  clearTimeout(dodgeTimer);
  clearInterval(countdownInterval);
  clearTimeout(roundPauseTimer);

  dragonFightActive = false;
  dragonStage = "idle";
  dragonDefeated = true;
  bossLocked = false;
  dragonHP = 0;
  updateDragonHUD();

  hideBossTimerSoon(700);
  hideDragonHudSoon(2000);

  outputText("<br><b>🏆 THE ENDER DRAGON HAS BEEN DEFEATED!</b>");
  outputText("The dragon lets out a final roar and bursts into a shower of XP. The End is saved! <b>YOU COMPLETED THE GAME!</b>");

  updateHUD();
}

// ==========================================
// PLAYER DAMAGE AND RESPAWNING
// ==========================================

function damagePlayer(reason) {
  const damage = 34;
  playHurt();

  playerHP = Math.max(0, playerHP - damage);

  outputText(`<br><b>💔 YOU GOT HIT! -${damage} HP!</b>`);
  outputText(reason);

  if (playerHP <= 0) {
    outputText("<br><b>☠️ YOU DIED!</b>");
    outputText("You have been defeated by the boss. You respawn at the Plains with 100 HP.");

    clearTimeout(dodgeTimer);
    clearInterval(countdownInterval);
    clearTimeout(roundPauseTimer);

    huskFightActive = false;
    dragonFightActive = false;
    huskDodgeCount = 0;

    const timerSection = document.getElementById("timer-section");
    if (timerSection) timerSection.style.display = "none";

    playerHP = 100;
    locationNum = 10;
    visited.add(locationNum);

    showLocation();
  } else {
    outputText(`<b>You have ${playerHP}/100 HP remaining.</b>`);
    outputText("The boss fight has reset. Type <b>ATTACK</b> to try again!");
  }

  updateHUD();
}

// ==========================================
// HUD: HEALTH BAR + MINIMAP
// ==========================================

function updateHUD() {
  // HEALTH BAR
  const hpText = document.getElementById("hp-text");
  const hpFill = document.getElementById("hp-fill");

  if (hpText) hpText.innerText = playerHP;

  if (hpFill) {
    hpFill.style.width = Math.max(0, playerHP) + "%";
    hpFill.style.background =
      playerHP > 60 ? "#2ecc71" :
      playerHP > 30 ? "#f1c40f" :
      "#e74c3c";
  }

  // MINIMAP
  const grid = document.getElementById("minimap-grid");
  if (!grid) return;

  const CELL_W = 64;
  const CELL_H = 38;

  grid.innerHTML = "";
  grid.style.display = "grid";
  grid.style.gridTemplateColumns = `repeat(${MAPWIDTH}, ${CELL_W}px)`;
  grid.style.gap = "4px";

  locations.forEach((location, index) => {
    const isPlayer = index === locationNum;
    const wasVisited = visited.has(index);

    const cell = document.createElement("div");

    cell.style.cssText = `
      width: ${CELL_W}px;
      height: ${CELL_H}px;
      display: flex;
      align-items: center;
      justify-content: center;
      text-align: center;
      padding: 2px;
      font-size: 9px;
      line-height: 1.1;
      border-radius: 4px;
      box-sizing: border-box;
      overflow: hidden;
      overflow-wrap: anywhere;
      background: ${isPlayer ? "#2ecc71" : wasVisited ? "#3a3a4a" : "#222"};
      color: ${isPlayer ? "#000" : wasVisited ? "#fff" : "#999"};
      border: 1px solid ${isPlayer ? "#fff" : "#555"};
      font-weight: ${isPlayer ? "bold" : "normal"};
    `;

    cell.innerText = location.name;
    cell.title = location.name;

    grid.appendChild(cell);
  });
}

function createMusicPopup() {
  if (document.getElementById("music-popup")) return;
  const overlay = document.createElement("div");
  overlay.id = "music-popup";
  overlay.style.cssText = "position:fixed;inset:0;background:rgba(0,0,0,.78);display:flex;align-items:center;justify-content:center;z-index:100000;font-family:monospace;padding:16px;box-sizing:border-box;";
  overlay.innerHTML = `
    <section role="dialog" aria-modal="true" aria-labelledby="music-title" style="position:relative;width:390px;max-width:100%;background:#20231f;color:#f5f5ed;border:3px solid #4b8a50;border-radius:12px;padding:28px;box-shadow:0 12px 45px #000;text-align:center;box-sizing:border-box;">
      <button id="music-close" aria-label="Close music popup" style="position:absolute;right:10px;top:8px;background:#3a3a3a;color:white;border:1px solid #777;border-radius:5px;font-size:24px;cursor:pointer;width:36px;height:36px;">×</button>
      <div style="font-size:42px;margin:8px;">♫</div>
      <h2 id="music-title" style="margin:8px 0 12px;">MINECRAFT ADVENTURE</h2>
      <p style="line-height:1.5;color:#d4ddcf;">Would you like original background music while you explore?</p>
      <button id="music-play" style="width:100%;padding:14px;background:#27ae60;color:white;border:2px solid #8cffaa;border-radius:6px;font-weight:bold;font-size:16px;cursor:pointer;">▶ PLAY MUSIC</button>
      <div style="margin-top:14px;text-align:left;font-size:12px;color:#ddd;">VOLUME <span id="music-volume-label">60%</span>
        <input id="music-volume" type="range" min="0" max="100" value="60" style="width:100%;accent-color:#2ecc71;">
      </div>
      <button id="music-skip" style="margin-top:12px;background:transparent;color:#ddd;border:0;text-decoration:underline;cursor:pointer;font:inherit;font-size:12px;">Continue without music</button>
    </section>`;
  document.body.appendChild(overlay);
  const close = () => overlay.remove();
  document.getElementById("music-play").addEventListener("click", () => { setMusic(true); close(); });
  document.getElementById("music-skip").addEventListener("click", close);
  document.getElementById("music-close").addEventListener("click", close);
  overlay.addEventListener("click", e => { if (e.target === overlay) close(); });
  const slider = document.getElementById("music-volume");
  slider.addEventListener("input", () => {
    const value = Number(slider.value);
    musicVolume = value / 100;
    document.getElementById("music-volume-label").textContent = value + "%";
    if (musicBus && audioCtx) musicBus.gain.setTargetAtTime(musicVolume, audioCtx.currentTime, 0.04);
  });
}

function createMusicControls() {
  if (document.getElementById("music-controls")) return;
  const controls = document.createElement("div");
  controls.id = "music-controls";
  controls.style.cssText = "position:fixed;bottom:12px;right:12px;z-index:998;font-family:sans-serif;display:flex;gap:6px;align-items:center;";
  controls.innerHTML = `<button id="music-toggle" style="background:#202020;color:white;border:1px solid #777;border-radius:6px;padding:9px 12px;cursor:pointer;">♫ Music: OFF</button><button id="music-settings" aria-label="Music settings" title="Music settings" style="background:#202020;color:white;border:1px solid #777;border-radius:6px;padding:9px 12px;cursor:pointer;">⚙</button>`;
  document.body.appendChild(controls);
  document.getElementById("music-toggle").addEventListener("click", () => setMusic(!musicOn));
  document.getElementById("music-settings").addEventListener("click", () => {
    if (!document.getElementById("music-popup")) createMusicPopup();
  });
}

function createHUD() {
  // Pop-in animation for the boss letter tiles
  if (!document.getElementById("boss-style")) {
    const st = document.createElement("style");
    st.id = "boss-style";
    st.textContent = "@keyframes bossPop{0%{transform:scale(0.2);opacity:0}70%{transform:scale(1.25);opacity:1}100%{transform:scale(1);opacity:1}}";
    (document.head || document.body).appendChild(st);
  }

  // TOP-LEFT HEALTH BAR
  if (!document.getElementById("hp-hud")) {
    const hpBox = document.createElement("div");
    hpBox.id = "hp-hud";
    hpBox.style.cssText = "position:fixed; top:12px; left:12px; background:#1e1e1e; color:#fff; border:2px solid #555; padding:10px 14px; font-family:sans-serif; border-radius:6px; z-index:999; min-width:190px; box-shadow:0 4px 10px rgba(0,0,0,0.4);";
    hpBox.innerHTML = `
      <div style="font-weight:bold; margin-bottom:4px; font-size:13px;">HEALTH: <span id="hp-text">100</span> / 100</div>
      <div style="width:100%; height:14px; background:#441111; border:1px solid #888; border-radius:3px; overflow:hidden;">
        <div id="hp-fill" style="width:100%; height:100%; background:#2ecc71; transition:width 0.3s, background 0.3s;"></div>
      </div>
    `;
    document.body.appendChild(hpBox);
  }

  // TOP-CENTER BOSS COMBO TIMER
  if (!document.getElementById("timer-section")) {
    const timerBox = document.createElement("div");
    timerBox.id = "timer-section";
    timerBox.style.cssText = "display:none; position:fixed; top:12px; left:50%; transform:translateX(-50%); background:#1a1005; color:#fff; border:3px solid #f39c12; padding:10px 20px; font-family:sans-serif; border-radius:8px; z-index:1000; min-width:290px; text-align:center; box-shadow:0 6px 18px rgba(0,0,0,0.65);";
    timerBox.innerHTML = `
      <div style="font-weight:bold; font-size:12px; color:#f39c12; letter-spacing:1px;"><span id="timer-label">BOSS ATTACK TIMER</span>: <span id="timer-text">3.2</span>s</div>
      <div id="combo-display" style="font-size:22px; font-weight:bold; letter-spacing:4px; margin:4px 0; color:#fff;">---</div>
      <div style="width:100%; height:12px; background:#332200; border:1px solid #888; border-radius:4px; overflow:hidden;">
        <div id="timer-fill" style="width:100%; height:100%; background:#f39c12;"></div>
      </div>
    `;
    document.body.appendChild(timerBox);
  }

  // DRAGON HEALTH BAR (shown only during the Ender Dragon fight)
  if (!document.getElementById("dragon-hud")) {
    const dragonBox = document.createElement("div");
    dragonBox.id = "dragon-hud";
    dragonBox.style.cssText = "display:none; position:fixed; top:150px; left:50%; transform:translateX(-50%); background:#12001a; color:#fff; border:3px solid #9b59b6; padding:8px 16px; font-family:sans-serif; border-radius:8px; z-index:1000; min-width:290px; text-align:center; box-shadow:0 6px 18px rgba(0,0,0,0.65);";
    dragonBox.innerHTML = `
      <div style="font-weight:bold; font-size:12px; color:#c39bd3; letter-spacing:1px;">🐉 ENDER DRAGON — <span id="dragon-phase-text">PHASE 1 — MEMORY</span></div>
      <div style="width:100%; height:14px; background:#2a0a3a; border:1px solid #888; border-radius:4px; overflow:hidden; margin:6px 0 2px;">
        <div id="dragon-hp-fill" style="width:100%; height:100%; background:#9b59b6; transition:width 0.3s;"></div>
      </div>
      <div style="font-size:11px;"><span id="dragon-hp-text">100/100</span> HP</div>
    `;
    document.body.appendChild(dragonBox);
  }

  // TOP-RIGHT MINIMAP (created here if your HTML doesn't already have #minimap-grid)
  if (!document.getElementById("minimap-grid")) {
    const mapBox = document.createElement("div");
    mapBox.id = "minimap-hud";
    mapBox.style.cssText = "position:fixed; top:12px; right:12px; background:#1e1e1e; color:#fff; border:2px solid #555; padding:8px 10px; font-family:sans-serif; border-radius:6px; z-index:999; box-shadow:0 4px 10px rgba(0,0,0,0.4);";
    mapBox.innerHTML = `
      <div style="font-weight:bold; margin-bottom:6px; font-size:12px; letter-spacing:1px;">MAP</div>
      <div id="minimap-grid"></div>
    `;
    document.body.appendChild(mapBox);
  }

  createMusicControls();
  createMusicPopup();
}

// Start the game after the HTML page has loaded.
if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", initGame);
} else {
  initGame();
}
