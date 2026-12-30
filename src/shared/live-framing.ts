// Encoders require even sides, so a 3:4 height can be rounded by one pixel.
export function isPortrait34({width,height}:{width:number;height:number}){
 return Math.abs(4*width-3*height)<=3
}
