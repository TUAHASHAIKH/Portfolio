// Extract the zero isosurface of the reference's signed-distance volume away
// from the render thread. Positions and normals stay on the GPU afterwards.
// The passage cannot open before this is done, so nothing here is worked out
// twice or thrown away: that would keep a quick visitor on a phone waiting.
const { abs, cos, floor, imul, max, min, sign, sin, sqrt, PI } = Math

// Squared Euclidean distance to the closest filled pixel, in linear time per
// row/column. Using an actual distance field preserves holes and disconnected
// pieces (the LinkedIn dot and WhatsApp handset) during surface attraction.
function distanceTransform(mask, filled) {
  const width=256,field=new Float32Array(width*width),output=new Float32Array(width*width)
  const input=new Float64Array(width),result=new Float64Array(width)
  const sites=new Int32Array(width),edges=new Float64Array(width+1)
  const transform=()=>{
    let k=0;sites[0]=0;edges[0]=-Infinity;edges[1]=Infinity
    for(let q=1;q<width;q++){
      let edge
      do {
        const p=sites[k]
        edge=((input[q]+q*q)-(input[p]+p*p))/(2*(q-p))
        if(edge<=edges[k])k--;else break
      } while(k>=0)
      k++;sites[k]=q;edges[k]=edge;edges[k+1]=Infinity
    }
    k=0
    for(let q=0;q<width;q++){
      while(edges[k+1]<q)k++
      const away=q-sites[k]
      result[q]=away*away+input[sites[k]]
    }
  }
  for(let y=0;y<width;y++){
    for(let x=0;x<width;x++)input[x]=(mask[y*width+x]>=128)===filled?0:1e10
    transform();for(let x=0;x<width;x++)field[y*width+x]=result[x]
  }
  for(let x=0;x<width;x++){
    for(let y=0;y<width;y++)input[y]=field[y*width+x]
    transform();for(let y=0;y<width;y++)output[y*width+x]=result[y]
  }
  return output
}

function socialVolume(mask) {
  const size=128,span=.65/1.2,step=span/size,halfDepth=.025,rounding=.004,distanceScale=.2
  const toInside=distanceTransform(mask,true),toOutside=distanceTransform(mask,false)
  const planar=new Float32Array(256*256)
  for(let i=0;i<planar.length;i++){
    const distance=sqrt(toInside[i])-sqrt(toOutside[i])
    planar[i]=(distance-sign(distance)*.5)*.43/256
  }
  const sample=(x,y)=>{
    const cx=(.5-x/.43)*256-.5,cy=(.5-y/.43)*256-.5
    const px=max(0,min(255,cx)),py=max(0,min(255,cy))
    const ix=floor(px),iy=floor(py),jx=min(255,ix+1),jy=min(255,iy+1)
    const fx=px-ix,fy=py-iy,ox=cx-px,oy=cy-py
    const top=planar[iy*256+ix]*(1-fx)+planar[iy*256+jx]*fx
    const bottom=planar[jy*256+ix]*(1-fx)+planar[jy*256+jx]*fx
    return top*(1-fy)+bottom*fy+sqrt(ox*ox+oy*oy)*.43/256
  }
  const layer=size*size,plane=new Float32Array(layer),distances=new Float32Array(size**3)
  for(let y=0;y<size;y++)for(let x=0;x<size;x++)plane[y*size+x]=sample((x+.5)*step-span*.5,(y+.5)*step-span*.5)+rounding
  // An icon is as deep behind its middle as in front of it, so mirror the back.
  for(let z=0,i=0;z<size/2;z++){
    const depth=abs((z+.5)*step-span*.5)-(halfDepth-rounding),front=depth>0?depth*depth:0
    for(let p=0;p<layer;p++,i++){
      const edge=plane[p],nearest=edge>depth?edge:depth
      distances[i]=(nearest>0?sqrt((edge>0?edge*edge:0)+front):nearest)-rounding
    }
    distances.copyWithin((size-1-z)*layer,z*layer,i)
  }
  // Adding a half and dropping the fraction rounds like Math.round here.
  const volume=new Uint8Array(size**3*4),last=size-1,shade=127.5/distanceScale
  for(let z=0,i=0,o=0;z<size/2;z++){
    const back=z>0?-layer:0
    let m=(last-z)*layer*4
    for(let y=0;y<size;y++){
      const up=y>0?-size:0,down=y<last?size:0
      for(let x=0;x<size;x++,i++,o+=4,m+=4){
        const dx=distances[x<last?i+1:i]-distances[x>0?i-1:i]
        const dy=distances[i+down]-distances[i+up]
        const dz=distances[i+layer]-distances[i+back]
        const scale=127.5/(sqrt(dx*dx+dy*dy+dz*dz)||1)
        const value=distances[i]*shade+127.5
        volume[o]=volume[m]=dx*scale+128;volume[o+1]=volume[m+1]=dy*scale+128
        volume[o+2]=dz*scale+128;volume[m+2]=-dz*scale+128
        volume[o+3]=volume[m+3]=(value>255?255:value>0?value:0)+.5
      }
    }
  }
  return {volume,volumeSize:size,distanceScale,halfDepth}
}

// The simulation keeps every grain in one texel of images this wide.
const COLUMNS = 256

function grainImage(positions) {
  const count = positions.length / 3, image = new Float32Array(COLUMNS * Math.ceil(count / COLUMNS) * 4)
  for (let i = 0, from = 0, to = 0; i < count; i++, from += 3, to += 4) {
    image[to] = positions[from]; image[to + 1] = positions[from + 1]; image[to + 2] = positions[from + 2]; image[to + 3] = 1
  }
  return image
}

// The middle orders this shape among the other transparent ones, as three would.
function boundingSphere(positions) {
  const low = [Infinity, Infinity, Infinity], high = [-Infinity, -Infinity, -Infinity]
  for (let i = 0; i < positions.length; i++) {
    const axis = i % 3
    low[axis] = min(low[axis], positions[i]); high[axis] = max(high[axis], positions[i])
  }
  const [x, y, z] = low.map((value, axis) => (value + high[axis]) * .5)
  let farthest = 0
  for (let i = 0; i < positions.length; i += 3) farthest = max(farthest, (positions[i] - x) ** 2 + (positions[i + 1] - y) ** 2 + (positions[i + 2] - z) ** 2)
  return { center: [x, y, z], radius: sqrt(farthest) }
}

self.onmessage = ({ data: { data, size, masks = [] } }) => {
  // Where the surface crosses the grid: a cell, times three, plus the axis it leaves by.
  const crossings = [], strides = [4, size * 4, size * size * 4]
  for (let z = 1; z < size - 1; z++) for (let y = 1; y < size - 1; y++) for (let x = 1; x < size - 1; x++) {
    const cell = (z * size + y) * size + x, start = data[cell * 4 + 3] - 127.5
    for (let axis = 0; axis < 3; axis++) {
      const end = data[cell * 4 + strides[axis] + 3] - 127.5
      if (start * end <= 0 && start !== end) crossings.push(cell * 3 + axis)
    }
  }
  // Dense subpixel grains retain the sculpture's smooth silhouette instead of
  // enlarging sparse particles into visible squares. Of sixteen for every
  // crossing, take an even share that matches the reference budget, without
  // concentrating samples in one region.
  const GRAINS = 16, sourceCount = crossings.length * GRAINS, count = sourceCount ? 150000 : 0
  const p = new Float32Array(count * 3), n = new Float32Array(count * 3)
  const cell = [0, 0, 0], normal = [0, 0, 0], tangent = [0, 0, 0], bitangent = [0, 0, 0]
  let current = -1, a = 0
  for (let i = 0; i < count; i++) {
    const source = floor(i * sourceCount / count), crossing = floor(source / GRAINS), sample = source - crossing * GRAINS
    if (crossing !== current) {
      current = crossing
      const axis = crossings[crossing] % 3, index = (crossings[crossing] - axis) / 3
      a = index * 4
      const b = a + strides[axis], start = data[a + 3] - 127.5, end = data[b + 3] - 127.5
      const blend = start / (start - end)
      for (let k = 0; k < 3; k++) normal[k] = (data[a + k] * (1 - blend) + data[b + k] * blend) / 127.5 - 1
      const length = Math.hypot(normal[0], normal[1], normal[2]) || 1
      for (let k = 0; k < 3; k++) normal[k] /= length
      const [rx, ry] = abs(normal[1]) < .9 ? [0, 1] : [1, 0]
      tangent[0] = -normal[2] * ry; tangent[1] = normal[2] * rx; tangent[2] = normal[0] * ry - normal[1] * rx
      const tangentLength = Math.hypot(tangent[0], tangent[1], tangent[2]) || 1
      for (let k = 0; k < 3; k++) tangent[k] /= tangentLength
      bitangent[0] = normal[1] * tangent[2] - normal[2] * tangent[1]
      bitangent[1] = normal[2] * tangent[0] - normal[0] * tangent[2]
      bitangent[2] = normal[0] * tangent[1] - normal[1] * tangent[0]
      cell[0] = index % size; cell[1] = floor(index / size) % size; cell[2] = floor(index / (size * size))
      cell[axis] += blend
    }
    const random = k => { const v = sin((a + sample * 73 + k * 317) * 12.9898) * 43758.5453; return v - floor(v) }
    const radius = sqrt(random(0)), angle = random(1) * PI * 2, along = cos(angle), aside = sin(angle), depth = random(2) - .5
    for (let k = 0; k < 3; k++) {
      const jitter = tangent[k] * radius * along + bitangent[k] * radius * aside + normal[k] * depth * .05
      p[i * 3 + k] = ((cell[k] + jitter) / (size - 1) - .5) * .65 / 1.2
      n[i * 3 + k] = normal[k]
    }
  }
  const social = masks.map(mask => {
    const field=socialVolume(mask)
    const inside=[],border=[],width=256
    for(let y=1;y<width-1;y++)for(let x=1;x<width-1;x++){
      const i=y*width+x
      if(mask[i]<128)continue
      inside.push(i)
      if(mask[i-1]<128||mask[i+1]<128||mask[i-width]<128||mask[i+width]<128)border.push(i)
    }
    const positions=new Float32Array(p.length),normals=new Float32Array(n.length)
    let seed=789123
    const random=()=>{seed=(imul(seed,1664525)+1013904223)>>>0;return seed/4294967296}
    for(let i=0;i<positions.length;i+=3){
      const side=random()<.28,list=side?border:inside
      const pixel=list[floor(random()*list.length)],x=pixel%width,y=floor(pixel/width)
      const sign=random()<.5?-1:1
      positions[i]=(.5-(x+random())/width)*.43
      positions[i+1]=(.5-(y+random())/width)*.43
      positions[i+2]=side?(random()-.5)*field.halfDepth*2:sign*(field.halfDepth+(random()-.5)*.001)
      if(side){
        const dx=mask[pixel-1]-mask[pixel+1],dy=mask[pixel-width]-mask[pixel+width],len=Math.hypot(dx,dy)||1
        normals[i]=-dx/len;normals[i+1]=-dy/len
      }else normals[i+2]=sign
    }
    return {positions,normals,...field}
  })
  // The page only has to pass these on. Working them out there held up a scroll.
  const images = [p, ...social.map(item => item.positions)].map(grainImage)
  const particleUv = new Float32Array(count * 2), rows = Math.ceil(count / COLUMNS)
  for (let i = 0; i < count; i++) {
    particleUv[i * 2] = (i % COLUMNS + .5) / COLUMNS
    particleUv[i * 2 + 1] = (floor(i / COLUMNS) + .5) / rows
  }
  self.postMessage({ positions: p, normals: n, social, images, particleUv, bounds: boundingSphere(p) },
    [p.buffer, n.buffer, particleUv.buffer, ...images.map(image => image.buffer), ...social.flatMap(item => [item.positions.buffer, item.normals.buffer, item.volume.buffer])])
}
