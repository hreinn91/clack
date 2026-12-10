// Every chat has a short name, a bird's, to tell chats apart at a glance:
// which chat you are talking to, and which one started a child chat. It comes
// from the chat's id, so it never needs storing and is the same everywhere.

export const CHAT_NAMES = [
  'Auk', 'Avocet', 'Bittern', 'Bunting', 'Buzzard', 'Chiffchaff', 'Chough', 'Coot', 'Crake', 'Crane',
  'Curlew', 'Dipper', 'Dotterel', 'Dove', 'Dunlin', 'Dunnock', 'Egret', 'Eider', 'Falcon', 'Fieldfare',
  'Finch', 'Fulmar', 'Gannet', 'Garganey', 'Godwit', 'Goldcrest', 'Goshawk', 'Grebe', 'Greenshank', 'Grouse',
  'Guillemot', 'Harrier', 'Hawfinch', 'Heron', 'Hobby', 'Hoopoe', 'Ibis', 'Jackdaw', 'Jay', 'Kestrel',
  'Kingfisher', 'Kite', 'Knot', 'Lapwing', 'Lark', 'Linnet', 'Magpie', 'Mallard', 'Martin', 'Merlin',
  'Nightingale', 'Nightjar', 'Nuthatch', 'Oriole', 'Osprey', 'Ouzel', 'Owl', 'Oystercatcher', 'Partridge', 'Peregrine',
  'Petrel', 'Pipit', 'Plover', 'Pochard', 'Puffin', 'Quail', 'Rail', 'Raven', 'Razorbill', 'Redpoll',
  'Redshank', 'Redstart', 'Redwing', 'Robin', 'Rook', 'Ruff', 'Sanderling', 'Sandpiper', 'Scaup', 'Scoter',
  'Shag', 'Shearwater', 'Shelduck', 'Shrike', 'Siskin', 'Skua', 'Skylark', 'Smew', 'Snipe', 'Sparrow',
  'Starling', 'Stilt', 'Stint', 'Stonechat', 'Swallow', 'Swift', 'Teal', 'Tern', 'Thrush', 'Treecreeper',
  'Turnstone', 'Twite', 'Wagtail', 'Warbler', 'Waxwing', 'Wheatear', 'Whimbrel', 'Whinchat', 'Wigeon', 'Woodcock',
  'Wren', 'Wryneck', 'Yellowhammer',
];

/** A chat's name, from its id: the same id always gives the same name. */
export function chatName(chatId: string): string {
  // FNV-1a over the id, case folded: ids are written in either case.
  let hash = 0x811c9dc5;
  for (const char of chatId.toLowerCase()) {
    hash ^= char.charCodeAt(0);
    hash = Math.imul(hash, 0x01000193);
  }
  return CHAT_NAMES[(hash >>> 0) % CHAT_NAMES.length]!;
}
