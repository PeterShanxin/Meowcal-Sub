// Where the holiday themes sit on the product site.
export default {
  fur: ["#F0AE72", "#BF7638"],
  scarf: ["#5B78C9", "#DCE5FF"],
  // The greeting is subtitled, one language after another, as the apps would do it.
  greeting: true,
  // The scene stands on the first of these with enough empty room above it.
  perches: [
    { on: ".facts", cell: 6, x: 0.39 },
    { on: ".facts", cell: 5, x: 0.4 },
    { on: ".facts", cell: 5, x: 0.452, small: true },
    { on: ".steps", cell: 6, room: true },
    { on: ".section", cell: 6, room: true },
  ],
  // Snow, confetti and petals settle on these.
  ledges: ".site-header .wrap, .showcase, .button, .facts, .steps > li, .cards > li, .panel",
};
