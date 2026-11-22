// The scenes in the demo's scene picker.
//
// To add a scene from Sketchfab:
// 1. On the model's page: Download 3D Model → choose the GLB option
//    (you need a free account). Prefer CC0 or CC-BY licenses.
// 2. Save the file in public/scenes/, e.g. public/scenes/diorama.glb
// 3. Add an entry below. `credit` is shown in the corner while the scene is
//    open, which covers CC-BY's attribution requirement.
//
// Trying a model without editing anything: drag a .glb file onto the demo
// page, or pick "Open a .glb file…" in the scene picker. Sketchfab files carry
// their title, author and license, and the demo shows that credit by itself.

export const SCENES = [
  { name: 'Room', builtIn: 'room' },
  {
    name: 'Whale of the Veil',
    url: 'scenes/whale-of-the-veil.glb',
    credit: '"Whale of the veil – Stylized animated model" by artikora (CC BY 4.0, via Sketchfab)',
  },
  {
    name: 'Modern Dining Room',
    url: 'scenes/modern-dining-room.glb',
    credit: '"Modern Dining Room" by dylanheyes (CC BY 4.0, via Sketchfab)',
    size: 0.75, // start a little zoomed out, so more of the room shows
    elevation: 7.5, // and a little higher, looking down at the table
  },
  // Fan art of characters and designs owned by others (Hololive, Lucasfilm).
  // The artists' CC BY license covers their models, not the characters or
  // ships they depict, so these are off for the public demo. To try them,
  // copy the files into public/scenes/ under these names and uncomment.
  // {
  //   name: 'Smol Ame terrarium',
  //   url: 'scenes/smol-ame-terrarium.glb',
  //   credit: '"Smol Ame in an Upcycled Terrarium [HololiveEn]" by Seafoam (CC BY 4.0, via Sketchfab)',
  // },
  // {
  //   name: 'Razor Crest',
  //   url: 'scenes/razor-crest.glb',
  //   credit: '"Razor Crest (Textured and animated)" by Elin (CC BY 4.0, via Sketchfab)',
  // },
  // {
  //   name: 'Diorama',
  //   url: 'scenes/diorama.glb',
  //   credit: '"Diorama" by Author Name, CC-BY 4.0, via Sketchfab',
  //   view: 'outside', // optional: 'camera' (the model's own camera), 'inside' or 'outside'.
  //                    // Leave it out to let the demo decide; the View button switches live.
  //   size: 1, // outside view only: 1 = about as wide as the screen; try 0.8 to 1.5
  //   elevation: 10, // optional: start this many degrees higher, looking down (0 = straight on)
  // },
];
