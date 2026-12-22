import { readFile, link, mkdtemp, rm } from 'node:fs/promises'
import { dirname, join } from 'node:path'

// 调用方负责切页和等待。截图前后都查路由和业务状态，防止异步重定向串图。
export async function capture(mp, route, file, ready) {
  const check = async () => {
    const page = await mp.currentPage()
    if (!page || page.path !== route.replace(/^\//, '') || !(await ready(page))) {
      throw Error('页面或状态不符，未采纳截图')
    }
  }
  await check()
  const { windowWidth, windowHeight } = await mp.systemInfo()
  const dir = await mkdtemp(join(dirname(file), '.wx-'))
  const path = join(dir, 'frame.png')
  try {
    await mp.screenshot({ path })
    await check()
    const data = await readFile(path)
    if (data.length < 45 || data.toString('hex', 0, 8) !== '89504e470d0a1a0a' ||
        data.toString('ascii', 12, 16) !== 'IHDR' || data.toString('ascii', data.length - 8, data.length - 4) !== 'IEND') {
      throw Error('PNG 截图缺失或截断')
    }
    await link(path, file)
    return { windowWidth, windowHeight, width: data.readUInt32BE(16), height: data.readUInt32BE(20) }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}
