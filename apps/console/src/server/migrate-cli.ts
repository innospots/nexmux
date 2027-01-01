import { migrateNexmuxDatabase } from './migrate.js'

migrateNexmuxDatabase()
  .then((result) => {
    console.log(JSON.stringify(result))
    if (result.failed > 0) process.exitCode = 5
  })
  .catch((error: Error) => {
    console.error(error.message)
    process.exit(1)
  })
