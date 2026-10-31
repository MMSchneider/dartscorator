FROM mariadb:10.11

# Empty schema, created on the first start of an empty data volume (build context = project root)
COPY sql/schema.sql /docker-entrypoint-initdb.d/01-schema.sql
