import fc from 'fast-check'

const seed = Number(process.env.ANINAMES_SEED ?? 0)
if (!Number.isSafeInteger(seed)) throw new Error('aninames: ANINAMES_SEED must be an integer')
fc.configureGlobal({ seed })
