/*
 * Project list for the showcase. This is the only file to edit when adding work.
 *
 * Each project becomes one wandering card. Fields:
 *   id      used in the page address, e.g. index.html#assignment-3
 *   label   small line on the card ("Assignment 3")
 *   title   main card text
 *   thumb   card picture (480x360 works best); omit and set camera: true for the camera face
 *   views   what the project sheet can show, in order. Each view is either
 *             { name, src, hint?, fit?, camera? }   a page from /original/ shown in a frame
 *             { name, gallery: [{ src, w, h, alt }] }  a set of images
 *           src paths point into /original/, so Taylor's files are never copied.
 *           fit: true centers and scales a fixed-size canvas to the frame.
 *           page: true marks a scrolling page (not a sketch), so it keeps its own layout.
 *           In a gallery, w and h are optional, and .mp4 or .webm files play as videos.
 *   draft   true keeps the project off the site until it is ready
 */
window.PROJECTS = [
  {
    id: "assignment-1",
    label: "Assignment 1",
    title: "Procession, by Spatial Pixel",
    thumb: "https://procession.s3.amazonaws.com/frontpage-gallery/image-1.png",
    views: [{ name: "Write-up", src: "original/assignment1/", page: true }],
  },
  {
    id: "assignment-2",
    label: "Assignment 2",
    title: "Skyline Builder, Graffiti Alley, The Orb, Wobble",
    thumb: "assets/thumbs/assignment2.jpg",
    views: [
      { name: "Skyline Builder", src: "original/assignment2/sketch1/", hint: "Click to place a building." },
      { name: "Graffiti Alley", src: "original/assignment2/sketch2/", hint: "Press and hold to spray. A, D, W, S and Q change the paint." },
      { name: "The Orb", src: "original/assignment2/sketch3/", hint: "Move your mouse." },
      { name: "Wobble", src: "original/assignment2/sketch4/", hint: "Move your mouse over the shapes." },
    ],
  },
  {
    id: "assignment-3",
    label: "Assignment 3",
    title: "Kaleido-square, Nebula Generator, The Tree, The Uneven Tree, Unwound",
    thumb: "assets/thumbs/assignment3.jpg",
    views: [
      { name: "Kaleido-square", src: "original/assignment3/sketch1/", hint: "Move your mouse." },
      { name: "Nebula Generator", src: "original/assignment3/sketch3/" },
      { name: "The Tree", src: "original/assignment3/sketch4/", hint: "Move your mouse." },
      { name: "The Uneven Tree", src: "original/assignment3/sketch5/", hint: "Move your mouse." },
      { name: "Unwound", src: "original/assignment3/sketch6/", hint: "Move your mouse." },
    ],
  },
  {
    id: "assignment-4",
    label: "Assignment 4",
    title: "Pen-plotter prints of Unwound, The Uneven Tree and Nebula Generator",
    thumb: "assets/thumbs/assignment4.jpg",
    views: [
      {
        name: "Prints",
        gallery: [
          { src: "assets/img/assignment4/unwound1.webp", w: 1600, h: 1056, alt: "Plotter print of Unwound, first version" },
          { src: "assets/img/assignment4/unwound2.webp", w: 1600, h: 1061, alt: "Plotter print of Unwound, second version" },
          { src: "assets/img/assignment4/uneventree1.webp", w: 1238, h: 1600, alt: "Plotter print of The Uneven Tree, first version" },
          { src: "assets/img/assignment4/uneventree2.webp", w: 1322, h: 1600, alt: "Plotter print of The Uneven Tree, second version" },
          { src: "assets/img/assignment4/nebulagenerator.webp", w: 1600, h: 1112, alt: "Plotter print of Nebula Generator" },
        ],
      },
      { name: "Unwound", src: "original/assignment4/sketch2/", fit: true, hint: "Move your mouse." },
      { name: "The Uneven Tree", src: "original/assignment4/sketch5/", fit: true, hint: "Move your mouse." },
      { name: "Nebula Generator", src: "original/assignment4/sketch1/", fit: true },
    ],
  },
  {
    id: "assignment-5",
    label: "Assignment 5",
    title: "Bezier Recursion",
    thumb: "assets/thumbs/assignment5.jpg",
    views: [
      {
        name: "Prints",
        gallery: Array.from({ length: 14 }, (_, i) => ({
          src: `assets/img/assignment5/bezier-${String(i + 1).padStart(2, "0")}.webp`,
          w: 1600,
          h: 1600,
          alt: `Bezier Recursion output ${i + 1} of 14`,
        })),
      },
      { name: "Bezier Recursion", src: "original/assignment5/sketch5/", fit: true, hint: "Move your mouse." },
    ],
  },
  {
    id: "assignment-6",
    label: "Assignment 6",
    title: "Blob Explorer, Inverted Blob Explorer",
    thumb: "assets/thumbs/assignment6.jpg",
    views: [
      { name: "Blob Explorer", src: "original/assignment6/sketch1/", hint: "Click the sketch, then move with W, A, S and D." },
      { name: "Inverted Blob Explorer", src: "original/assignment6/sketch2/", hint: "Click the sketch, then move with W, A, S and D." },
    ],
  },
  /*
   * ASSIGNMENT 7 TEMPLATE: projection mapping photos.
   * 1. Put the photos in original/assignment7/photos/ named 01.jpg, 02.jpg, ...
   *    Resize them first: on a Mac, run `sips -Z 1600 *.jpg` in that folder (about 300 KB each).
   * 2. Make the gallery list below match your photos, and write a short alt
   *    text for each one: what is projected, onto what.
   * 3. Change draft: true to draft: false.
   * A video can go in the same list as a photo, e.g. { src: ".../walkthrough.mp4", alt: "..." }.
   */
  {
    id: "assignment-7",
    label: "Assignment 7",
    title: "Projection mapping",
    draft: false,
    thumb: "original/assignment7/photos/01.jpg",
    views: [
      {
        name: "Photos",
        gallery: [
          { src: "original/assignment7/photos/01.jpg", alt: "" },
          { src: "original/assignment7/photos/02.jpg", alt: "" },
          { src: "original/assignment7/photos/03.jpg", alt: "" },
          { src: "original/assignment7/photos/04.jpg", alt: "" },
          { src: "original/assignment7/photos/05.jpg", alt: "" },
          { src: "original/assignment7/photos/06.jpg", alt: "" },
          { src: "original/assignment7/photos/07.jpg", alt: "" },
        ],
      },
    ],
  },
  {
    id: "assignment-8",
    label: "Assignment 8",
    title: "Hand-tracking sketch",
    camera: true,
    views: [
      {
        name: "Hand-tracking sketch",
        src: "original/assignment8/",
        fit: true,
        camera: true,
        hint: "Uses your camera. Move your thumb and index finger apart to zoom.",
      },
    ],
  },
  {
    id: "assignment-9",
    label: "Assignment 9",
    title: "Sonified Affordances",
    camera: true,
    views: [
      {
        name: "Sonified Affordances",
        src: "original/assignment9/",
        fit: true,
        camera: true,
        hint: "Uses your camera and sound. Click to start audio, then cross the hidden lines with a fingertip. V shows the video, D shows the lines.",
      },
    ],
  },
  {
    id: "final",
    label: "Final",
    title: "To-do printer",
    thumb: "assets/thumbs/final.jpg",
    views: [{ name: "To-do printer", src: "original/final2.0/", page: true, hint: "Needs the printer's broker login." }],
  },
];
