/*
 * 👋 Hello! This is an ml5.js example made and shared with ❤️.
 * Learn more about the ml5.js project: https://ml5js.org/
 * ml5.js license and Code of Conduct: https://github.com/ml5js/ml5-next-gen/blob/main/LICENSE.md
 *
 * This example demonstrates hand tracking on live video through ml5.handPose.
 */

let handPose;
let video;
let hands = [];
let dotNum = 0 


let thumbTip = [0,0]
let indexTip = [0,0]

let fingerDistance = 0

let shapePoints = []
let numPoints = 6

let zoom = 0.8;
let videoPosX = 0;
let videoPosY = 0;
let tempX;
let tempY;

// smoothed copies of the 21 hand keypoints
let smoothPoints = []
// how fast the smoothed points catch up (0 = never move, 1 = no smoothing)
let smoothAmount = 0.7

const myTimeout = setTimeout(testing, 1000);

async function setup() {
  createCanvas(640, 480);
  
  // Load the handPose model asynchronously
  handPose = await ml5.handPose({maxHands: 1,flipped: true});

  video = await createCapture(VIDEO);
  
  video.size(640, 480);
  video.hide();

  imageMode(CENTER);
  // start detecting hands from the webcam video
  
  for(let i = 0; i< numPoints; i++){
    shapePoints[i] = []
    for(let j = 0; j<2; j++){
      if(j == 0){
        shapePoints[i][j] = random(width)
      }
       if(j == 1){
        shapePoints[i][j] = random(height)
      }
    }
  }


}

function draw() {
  fill(0);
  rect(0, 0, width, height);
  // Draw the webcam video
  push()

  //
  translate(width, 1)
  scale(-1, 1)
 
  image(video, videoPosX, videoPosY, width*zoom, height*zoom);

  fill(0)
  noStroke()

  // else{
  //   ellipse(25,150,0)
  // }

  // ellipse(400, 400, 100,100) 

  // Draw all the tracked hand points
  for (let i = 0; i < hands.length; i++) {
    let hand = hands[i];

    for (let j = 0; j < hand.keypoints.length; j++) {

      let keypoint = hand.keypoints[j];

      // first time we see this point, start the smoothed point right on it
      if (smoothPoints[j] == undefined) {
        smoothPoints[j] = { x: keypoint.x, y: keypoint.y }
      }

      // move the smoothed point part of the way toward the new keypoint
      smoothPoints[j].x = lerp(smoothPoints[j].x, keypoint.x, smoothAmount)
      smoothPoints[j].y = lerp(smoothPoints[j].y, keypoint.y, smoothAmount)

      // from here on, use the smoothed point instead of the raw keypoint
      let smoothed = smoothPoints[j]


      if (j == dotNum){
        noFill();
        stroke(0);
      }

      if(j == 4){
        thumbTip = [smoothed.x, smoothed.y]
        tempX = smoothed.x
        tempY = smoothed.y
      }

      if(j == 8){
        indexTip = [smoothed.x, smoothed.y];
        videoPosX = width - ((smoothed.x + tempX) / 2)
        videoPosY = (smoothed.y + tempY) / 2
      }
      
      
    }

    fingerDistance = dist(thumbTip[0],thumbTip[1], indexTip[0], indexTip[1])

    zoom = map(fingerDistance, 0, 200, 0, 1);
    pop()
  } 


}

// Callback function for when handPose outputs data
function gotHands(results) {
  // save the output to the hands variable
  console.log('gotHands')
  hands = results;
}


function testing(){
  handPose.detectStart(video, gotHands);
}