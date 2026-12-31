// Where the holiday themes sit on the product site.
export default {
  fur: ["#F0AE72", "#BF7638"],
  scarf: ["#5B78C9", "#DCE5FF"],
  // The greeting is subtitled, one language after another, as the apps would do it.
  greeting: true,
  // The scene stands on the first of these with enough empty room above it.
  perches: [
    { on: ".ground", cell: 6, x: 0.06 },
    { on: ".ground", cell: 5, x: 0.05 },
    { on: ".screen", cell: 5, x: 0.5 },
    { on: ".reel", cell: 5, x: 0.5, room: true },
  ],
  // Snow, confetti and petals settle on these.
  ledges: ".screen, .button, .ground, .rim, .shot",
};
