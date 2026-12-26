//! Fictional field journal and moving lake. Only scoring sees line IDs and source strings.
use crate::{canvas::Canvas, Rect, Result, H, W};

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Scene {
    Page,
    Scroll,
    Video,
    Hud,
}
pub const SCENES: [Scene; 4] = [Scene::Page, Scene::Scroll, Scene::Video, Scene::Hud];

pub struct Line {
    pub id: usize,
    pub rect: Rect,
    pub small: bool,
    pub text: String,
}

impl Scene {
    pub fn draw(self, canvas: &mut Canvas, tick: i32) -> Result<Vec<Line>> {
        let mut truth = Vec::new();
        let page = matches!(self, Self::Page | Self::Scroll);
        if page {
            canvas.pixels().fill(0xf7f6f1);
            canvas.fill(0, 0, 480, H as i32, 0xe5ece9);
            canvas.fill(1960, 0, 2, H as i32, 0xcddad4);
        } else {
            lake(canvas.pixels(), tick);
        }
        let mut line = |id, x, y, px, text: &str| -> Result<()> {
            let color = if !page {
                0xffffff
            } else if px <= 13 {
                0x637779
            } else {
                0x172e34
            };
            if !page {
                for (dx, dy) in [(-2, 0), (2, 0), (0, 2), (0, -2)] {
                    canvas.text(x + dx, y + dy, px, 0x0c2334, text)?;
                }
            }
            let rect = canvas.text(x, y, px, color, text)?;
            if rect.y0 >= 0 && rect.y1 <= H as i32 {
                truth.push(Line {
                    id,
                    rect,
                    small: px <= 18,
                    text: text.into(),
                });
            }
            Ok(())
        };
        if page {
            line(0, 64, 58, 36, "Field notes")?;
            for (i, item) in [
                "Trail index",
                "The north shore",
                "Bird sightings",
                "Weather station",
                "Walking routes",
                "Letters from camp",
            ]
            .iter()
            .enumerate()
            {
                line(
                    1 + i,
                    68,
                    210 + 92 * i as i32,
                    [10, 12, 14, 16, 18, 11][i],
                    item,
                )?;
            }
            line(7, 2040, 90, 28, "On this walk")?;
            for (i, label) in [
                "Starting point",
                "Crossing the inlet",
                "Before sunset",
                "Return by ferry",
            ]
            .iter()
            .enumerate()
            {
                line(8 + i, 2040, 185 + 76 * i as i32, 12 + i as i32, label)?;
            }
            let offset = if self == Self::Scroll { tick * 24 } else { 0 };
            line(12, 608, 55 - offset, 52, "An evening on Juniper Lake")?;
            for (i, (a, b)) in [
                (
                    "The path begins at the old ferry house.",
                    "Follow the blue marks along the water.",
                ),
                (
                    "A pair of herons flew across the inlet.",
                    "We watched them land near the reeds.",
                ),
                (
                    "The tide had left a narrow line of shells.",
                    "Some were no larger than a grain of rice.",
                ),
                (
                    "Beyond the footbridge the wind fell away.",
                    "The lake was almost still.",
                ),
                (
                    "We stopped for tea under the tallest pine.",
                    "A bell rang twice on the far shore.",
                ),
                (
                    "Even in the shade the stones felt warm.",
                    "The last boat slipped past the island.",
                ),
                (
                    "Above the ridge the first stars appeared.",
                    "We packed our cups and turned for home.",
                ),
                (
                    "Lanterns marked the path back to camp.",
                    "A night bird called from the cedar trees.",
                ),
                (
                    "At the gate we found a folded map.",
                    "Someone had drawn a fox in the margin.",
                ),
                (
                    "The next morning brought a soft rain.",
                    "Our footprints were gone by noon.",
                ),
                (
                    "From the shelter we could see the bay.",
                    "One small light moved between the trees.",
                ),
                (
                    "An empty canoe rested by the steps.",
                    "We tied it to the dock with a spare rope.",
                ),
                (
                    "A new trail runs along the valley floor.",
                    "It leads to a clearing above the falls.",
                ),
                (
                    "There is a spring behind the cabin.",
                    "We filled our bottles for the climb.",
                ),
            ]
            .iter()
            .enumerate()
            {
                let y = 212 + i as i32 * 176 - offset;
                line(13 + i, 610, y, 30, a)?;
                line(13 + i, 610, y + 43, 30, b)?;
            }
        } else if self == Self::Video {
            line(0, 122, 82, 28, "FIELD RECORDINGS")?;
            line(1, 123, 149, 18, "Juniper Lake  /  North bank")?;
            line(
                2,
                1930,
                180,
                32,
                ["Before dusk", "After sunset", "Night falls"][(tick / 14) as usize % 3],
            )?;
            line(
                3,
                770,
                1220,
                56,
                [
                    "We can still catch the last ferry.",
                    "Do you see the light on the pier?",
                    "That must be the boat coming in.",
                    "Let's wait here by the water.",
                ][(tick / 8) as usize % 4],
            )?;
        } else {
            line(0, 98, 84, 42, "Juniper Crossing")?;
            line(1, 100, 180, 26, "Find the old ferry house")?;
            line(1, 100, 219, 26, "Follow the lights along the shore")?;
            line(2, 2120, 88, 26, &format!("Altitude  {} m", 816 + tick / 3))?;
            line(3, 2120, 158, 18, "Wind from the east")?;
            line(4, 1110 + tick * 12, 674 - tick * 2, 32, "North pier")?;
            line(5, 98, 1210, 30, &format!("Energy  {} / 100", 96 - tick / 5))?;
            line(6, 98, 1290, 22, "Travel pack")?;
            line(7, 2090, 1280, 26, "Open trail map")?;
        }
        Ok(truth)
    }
}

fn blend(a: u32, b: u32, fraction: f32) -> u32 {
    let k = (fraction.clamp(0., 1.) * 256.) as u32;
    let mix = |mask: u32| (((a & mask) * (256 - k) + (b & mask) * k) >> 8) & mask;
    mix(0xff00ff) | mix(0xff00)
}

fn noise(i: i32) -> f32 {
    let n = (i as u32 ^ 621).wrapping_mul(0x9e3779b9);
    (n ^ n.rotate_left(13)).wrapping_mul(0x85ebca6b) as f32 / u32::MAX as f32
}

fn ridge(x: i32) -> f32 {
    [512, 256, 128, 64, 32, 16, 8, 4]
        .into_iter()
        .map(|s| {
            let a = noise(x.div_euclid(s));
            let b = noise(x.div_euclid(s) + 1);
            a * s as f32 + (b - a) * x.rem_euclid(s) as f32
        })
        .sum()
}

fn lake(pixels: &mut [u32], tick: i32) {
    let sun = 1660 - tick * 4;
    for y in 0..920 {
        let sky = blend(0x224868, 0xffb584, (y as f32 / 900.).powf(1.4));
        let dy = (y as i32 - 490).pow(2);
        for (x, p) in pixels[y * W..(y + 1) * W].iter_mut().enumerate() {
            let r = ((x as i32 - sun).pow(2) + dy) as f32;
            *p = if r < 80. * 80. {
                0xffefc9
            } else {
                blend(sky, 0xffbe7e, 1. / (1. + r / 105000.))
            };
        }
    }
    for (layer, color) in [0x987f83, 0x665f73, 0x3a526a, 0x15374e]
        .into_iter()
        .enumerate()
    {
        let i = layer as i32;
        for x in 0..W {
            let u = x as i32 + tick * (6 + i * 4) + 1777 * i;
            let y = 830 + 74 * i - (ridge(u) * 0.52) as i32
                + (180 - (x as i32 - 1430).abs() / 4).max(0);
            for row in y.max(0) as usize..920 {
                pixels[row * W + x] = color;
            }
        }
    }
    for y in 920..H {
        let d = y - 920;
        let shift = ((noise(y as i32 + tick * 2) - 0.5) * (15. + d as f32 / 3.)) as i32;
        for x in 0..W {
            let u = (x as i32 + shift).clamp(0, W as i32 - 1) as usize;
            let reflection = pixels[(919 - d) * W + u];
            let water = blend(reflection, 0x102e43, 0.30 + d as f32 / 1300.);
            let glint = noise((x / 52 + y * 73) as i32 + tick);
            pixels[y * W + x] = blend(
                water,
                0xffc58c,
                if glint > 0.88 && (u as i32 - sun).abs() < 135 {
                    0.6
                } else {
                    glint * 0.09
                },
            );
        }
    }
}
