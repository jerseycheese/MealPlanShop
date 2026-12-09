import 'dotenv/config';
import { createApp } from './index';

const PORT = parseInt(process.env.API_PORT ?? process.env.PORT ?? '3101', 10);

createApp().listen(PORT, () => {
  console.log(`MealPlanShop server listening on port ${PORT}`);
});
