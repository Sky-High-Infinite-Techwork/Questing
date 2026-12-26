// What the app suggests for each kind of work, from the words in a title. Search and Profile use it too.
import type { JobType } from "./job-types.ts";

interface JobSuggestions {
  /** Words in a title that point to this kind of work. All lowercase. */
  titleWords: readonly string[];
  /** The usual tools. A new post starts with the first one. */
  usualTools: readonly string[];
}

export const jobSuggestions: Readonly<Record<JobType, JobSuggestions>> = {
  Landscaping: {
    titleWords: [
      "yard",
      "lawn",
      "mow",
      "garden",
      "weed",
      "tree",
      "trim",
      "hedge",
      "plant",
      "mulch",
    ],
    usualTools: ["Rake", "Mower", "String trimmer", "Leaf blower", "Hedge trimmer", "Wheelbarrow"],
  },
  "Yard cleanup": {
    titleWords: ["rake", "leaves", "leaf", "debris", "brush", "yard", "bag", "haul"],
    usualTools: ["Rake", "Leaf blower", "Wheelbarrow", "Gloves", "Truck & trailer"],
  },
  "Snow removal": {
    titleWords: ["snow", "shovel", "plow", "driveway", "ice", "roof", "sidewalk"],
    usualTools: ["Shovel", "Snow blower", "Roof rake", "Ice chipper"],
  },
  Moving: {
    titleWords: [
      "move",
      "moving",
      "couch",
      "sofa",
      "furniture",
      "boxes",
      "lift",
      "truck",
      "load",
      "unload",
    ],
    usualTools: ["Hand truck / dolly", "Moving straps", "Gloves", "Truck & trailer"],
  },
  "General labor": {
    titleWords: ["haul", "lift", "labor", "carry", "dig", "help", "load"],
    usualTools: ["Gloves", "Shovel", "Wheelbarrow", "Truck & trailer"],
  },
  Handyman: {
    titleWords: ["fix", "repair", "install", "hang", "assemble", "mount", "door", "shelf"],
    usualTools: ["Cordless drill", "Level", "Stud finder", "Step ladder", "Hammer + hand tools"],
  },
  Fencing: {
    titleWords: ["fence", "post", "rail", "gate"],
    usualTools: ["Post-hole digger", "Cordless drill", "Level", "Circular saw", "Tamping bar"],
  },
  Painting: {
    titleWords: ["paint", "stain", "wall", "shed", "deck", "trim"],
    usualTools: [
      "Rollers + brushes",
      "Drop cloth",
      "Step ladder",
      "Paint sprayer",
      "Painter’s tape",
    ],
  },
  Cleaning: {
    titleWords: ["clean", "gutter", "wash", "window", "dust", "vacuum", "garage"],
    usualTools: ["Vacuum", "Extension ladder", "Pressure washer", "Gutter scoop", "Buckets + rags"],
  },
  Firewood: {
    titleWords: ["firewood", "split", "stack", "wood", "cord"],
    usualTools: ["Splitting maul", "Log splitter", "Chainsaw", "Wheelbarrow", "Gloves"],
  },
  "Farm and ranch": {
    titleWords: ["hay", "bale", "barn", "cattle", "horse", "feed", "ranch", "farm"],
    usualTools: ["Gloves", "Hay hooks", "Pitchfork", "Truck & trailer"],
  },
  "Pet care": {
    titleWords: ["dog", "cat", "pet", "walk", "feed", "sit"],
    usualTools: ["Leashes + bags"],
  },
  "Tech help": {
    titleWords: [
      "phone",
      "computer",
      "tv",
      "wifi",
      "setup",
      "set",
      "up",
      "printer",
      "laptop",
      "email",
    ],
    usualTools: [],
  },
  Errands: {
    titleWords: ["grocery", "groceries", "pickup", "pick", "drop", "errand", "deliver", "store"],
    usualTools: ["Cooler"],
  },
  Childcare: {
    titleWords: ["kids", "babysit", "babysitting", "child", "children", "nanny"],
    usualTools: [],
  },
};
