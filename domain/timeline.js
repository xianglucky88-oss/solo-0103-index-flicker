export function timeline(frames){let elapsed=0;return frames.map(frame=>{const begin=elapsed;elapsed+=frame.delay;return {begin,end:elapsed,ms:frame.delay*10};});}
