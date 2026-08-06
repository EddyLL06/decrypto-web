import fs from 'node:fs';

const SOURCE = '/usr/share/dict/web2';
const OUT = new URL('../public/words.cjs', import.meta.url);

// A small curated starter set shown first in the picker.
const curated = [
  'apple', 'anchor', 'arrow', 'autumn', 'astronaut', 'avalanche', 'banana', 'balloon', 'bamboo', 'battery',
  'beacon', 'bear', 'beetle', 'bicycle', 'bird', 'blanket', 'blossom', 'blueberry', 'boat', 'bonfire',
  'book', 'bottle', 'bridge', 'broom', 'bubble', 'butterfly', 'button', 'cactus', 'cake', 'camera',
  'candle', 'candy', 'canyon', 'castle', 'cat', 'caterpillar', 'cave', 'cereal', 'chain', 'chair',
  'cherry', 'chess', 'chicken', 'chimney', 'chocolate', 'church', 'circus', 'city', 'clock', 'cloud',
  'clown', 'coconut', 'coffee', 'coin', 'compass', 'cookie', 'coral', 'corn', 'cotton', 'couch',
  'crab', 'crayon', 'cricket', 'crown', 'crystal', 'cupcake', 'curtain', 'daisy', 'dance', 'desert',
  'diamond', 'dinosaur', 'dolphin', 'dragon', 'dragonfly', 'drum', 'eagle', 'earth', 'eclipse', 'egg',
  'elevator', 'engine', 'envelope', 'eraser', 'family', 'farm', 'feather', 'fence', 'festival', 'fire',
  'firefly', 'fireworks', 'fish', 'flag', 'flame', 'flashlight', 'flower', 'flute', 'fog', 'forest',
  'fountain', 'fox', 'frog', 'galaxy', 'garden', 'garlic', 'gem', 'ghost', 'giant', 'ginger',
  'giraffe', 'glacier', 'glass', 'glasses', 'glove', 'glue', 'goldfish', 'grape', 'grass', 'guitar',
  'hammer', 'hamster', 'harbor', 'harp', 'hat', 'hawk', 'hedgehog', 'helicopter', 'hill', 'honey',
  'horn', 'horse', 'hospital', 'hotdog', 'house', 'hurricane', 'ice', 'iceberg', 'icicle', 'igloo',
  'island', 'jellyfish', 'jewel', 'jungle', 'kangaroo', 'kettle', 'key', 'keyboard', 'kite', 'kitten',
  'ladder', 'ladybug', 'lake', 'lamp', 'lantern', 'laptop', 'leaf', 'lemon', 'letter', 'library',
  'lighthouse', 'lightning', 'lily', 'lion', 'lizard', 'llama', 'lobster', 'lock', 'lotus', 'luggage',
  'magic', 'magnet', 'mailbox', 'map', 'marble', 'mask', 'meadow', 'melody', 'melon', 'meteor',
  'microphone', 'microscope', 'milk', 'mirror', 'mist', 'moon', 'morning', 'mosaic', 'mountain', 'mouse',
  'mushroom', 'music', 'napkin', 'necklace', 'needle', 'nest', 'net', 'night', 'notebook', 'ocean',
  'octopus', 'onion', 'opera', 'orange', 'orbit', 'orchid', 'otter', 'owl', 'oyster', 'paint',
  'palette', 'pancake', 'paper', 'parachute', 'parrot', 'pasta', 'path', 'paw', 'pea', 'peach',
  'peanut', 'pearl', 'pen', 'pencil', 'penguin', 'pepper', 'perfume', 'petal', 'phone', 'photo',
  'piano', 'picnic', 'picture', 'pie', 'pig', 'pigeon', 'pillow', 'pilot', 'pineapple', 'pin',
  'pinecone', 'pirate', 'pizza', 'planet', 'plant', 'plastic', 'plate', 'playground', 'plum', 'pocket',
  'poem', 'polar', 'popcorn', 'poppy', 'portrait', 'postcard', 'potato', 'princess', 'pumpkin', 'puppy',
  'puzzle', 'pyramid', 'quill', 'quilt', 'rabbit', 'raccoon', 'radar', 'radio', 'rainbow', 'rake',
  'raspberry', 'rat', 'raven', 'recipe', 'reef', 'ribbon', 'rice', 'ring', 'river', 'road',
  'robot', 'rocket', 'rock', 'roof', 'room', 'root', 'rope', 'rose', 'rowboat', 'rubber',
  'ruler', 'saddle', 'sailboat', 'salad', 'salt', 'sand', 'sandwich', 'satellite', 'sauce', 'saucer',
  'saxophone', 'scarf', 'school', 'science', 'scissors', 'sea', 'seagull', 'seashell', 'seed', 'shadow',
  'shark', 'sheep', 'shell', 'ship', 'shirt', 'shoe', 'shop', 'shovel', 'shower', 'shrimp',
  'signal', 'silk', 'silver', 'singer', 'skeleton', 'sky', 'skyscraper', 'sled', 'sleep', 'slide',
  'snail', 'snake', 'snow', 'snowman', 'soap', 'sock', 'sofa', 'song', 'spaceship', 'spark',
  'spider', 'sponge', 'spoon', 'spring', 'square', 'squirrel', 'stairs', 'star', 'station', 'statue',
  'steam', 'stone', 'storm', 'story', 'stove', 'strawberry', 'stream', 'street', 'string', 'submarine',
  'sugar', 'suitcase', 'summer', 'sun', 'sunflower', 'sunrise', 'sunset', 'surf', 'swan', 'sweater',
  'swing', 'sword', 'table', 'tail', 'tank', 'tape', 'tea', 'teacher', 'team', 'teapot',
  'telescope', 'temple', 'tent', 'theater', 'thermometer', 'thread', 'thunder', 'ticket', 'tiger', 'toast',
  'tomato', 'tongue', 'tooth', 'torch', 'tornado', 'tortoise', 'tower', 'toy', 'train', 'trampoline',
  'treasure', 'tree', 'triangle', 'tribe', 'trophy', 'truck', 'trumpet', 'trunk', 'tulip', 'tunnel',
  'turkey', 'turtle', 'umbrella', 'unicorn', 'valley', 'van', 'vase', 'vegetable', 'veil', 'velvet',
  'village', 'violin', 'volcano', 'wagon', 'wall', 'walnut', 'wand', 'water', 'waterfall', 'wave',
  'web', 'whale', 'wheat', 'wheel', 'whistle', 'willow', 'wind', 'window', 'wing', 'winter',
  'wire', 'wizard', 'wolf', 'wood', 'worm', 'wrench', 'xylophone', 'yacht', 'yarn', 'zebra',
  'zipper', 'zoo',
];

const banned = new Set([
  'anal', 'anus', 'arse', 'ass', 'bastard', 'bitch', 'blowjob', 'boob', 'bullshit', 'clit',
  'cock', 'cocksucker', 'crap', 'cunt', 'damn', 'dick', 'dickhead', 'douche', 'fag', 'faggot',
  'fuck', 'fucker', 'hell', 'jackass', 'jerk', 'jizz', 'motherfucker', 'nigga', 'nigger', 'piss',
  'porn', 'prick', 'pussy', 'rape', 'retard', 'sex', 'shit', 'slut', 'tit', 'tits',
  'twat', 'vagina', 'wanker', 'whore',
]);

const seen = new Set();
const starter = [];
for (const raw of curated) {
  const w = raw.toLowerCase();
  if (/^[a-z]{3,10}$/.test(w) && !seen.has(w)) {
    seen.add(w);
    starter.push(w);
  }
}

const lines = fs.readFileSync(SOURCE, 'utf8').split('\n');
const dictionary = [];
for (const raw of lines) {
  const w = raw.trim();
  if (!/^[a-z]{3,10}$/.test(w)) continue;
  if (banned.has(w)) continue;
  if (seen.has(w)) continue;
  seen.add(w);
  dictionary.push(w);
}
dictionary.sort((a, b) => a.localeCompare(b));

const all = [...starter, ...dictionary];
const body = `// Decrypto word bank\n// Curated starter words plus words filtered from the system word list.\nconst WORD_BANK = ${JSON.stringify(all)};\nif (typeof window !== 'undefined') window.WORD_BANK = WORD_BANK;\nif (typeof module !== 'undefined') module.exports = WORD_BANK;\n`;
fs.writeFileSync(OUT, body);
console.log(`Wrote ${all.length} words to ${OUT.pathname}`);
