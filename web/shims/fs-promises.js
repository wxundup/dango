import { promises } from './vfs.js'
export const { readFile, writeFile, appendFile, mkdir, readdir, stat, lstat, unlink, rm, rmdir, rename, copyFile, access, realpath, open, chmod, utimes } = promises
export default promises
