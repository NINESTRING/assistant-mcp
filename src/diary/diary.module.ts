import { Module } from '@nestjs/common';
import { DiaryService } from './diary.service.js';
import { DiaryTools } from './diary.tools.js';

@Module({
  providers: [DiaryService, DiaryTools],
})
export class DiaryModule {}
