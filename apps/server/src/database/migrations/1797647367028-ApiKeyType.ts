import { MigrationInterface, QueryRunner } from 'typeorm';

export class ApiKeyType1797647367028 implements MigrationInterface {
  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "api_key" ADD "type" varchar(16) NOT NULL DEFAULT 'inference';`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "api_key" DROP COLUMN "type";`);
  }
}
