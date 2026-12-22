from fastapi import FastAPI

import database
from receipts import router

database.init_db()
app = FastAPI(title="Nalo Receipt Generator")
app.include_router(router)
