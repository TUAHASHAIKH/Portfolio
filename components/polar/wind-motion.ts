export const WIND_COUNT = 1200

// The original wind adds an acceleration and keeps 0.9 of the speed 60 times a
// second. `steps` is how many of those one frame spans, whole or not, so snow
// moves in every frame of any display. A fixed step cannot: whenever a refresh
// comes a moment early it moves nothing, then twice as far in the next one.
export function stepWind(positions: Float32Array, velocities: Float32Array, seeds: Float32Array, time: number, steps = 1) {
  // Friction pulls the speed towards nine accelerations; travel is its integral.
  const kept=.9**steps, travel=(1-kept)/.1*.9
  for (let i=0;i<seeds.length;i++) {
    const j=i*3, seed=seeds[i]
    for(let axis=0;axis<3;axis++){
      const acceleration=axis===0?(Math.sin(time*.2+seed*15.6547)+Math.sign(seed-.5)*2)*.00075+.0025:axis===1?-.004*(.5+.3*((seed*31.342)%1)):.0025
      const bound=axis===1?10:25, settled=acceleration*9, excess=velocities[j+axis]-settled
      const value=positions[j+axis]+settled*steps+excess*travel
      velocities[j+axis]=settled+excess*kept
      positions[j+axis]=((value+bound)%(bound*2)+bound*2)%(bound*2)-bound
    }
  }
}
