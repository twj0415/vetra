package referencestorage

import (
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strconv"
)

func UploadWorkspaceMedia(ctx context.Context, dir string, ids []string, copyOwned func(string, string) error) (map[string]string, error) {
	if len(ids) == 0 || len(ids) > 20 {
		return nil, errors.New("参考素材数量无效")
	}
	config, err := Load(dir)
	if err != nil {
		return nil, err
	}
	temp := filepath.Join(dir, "cache", "tmp")
	if err = os.MkdirAll(temp, 0700); err != nil {
		return nil, err
	}
	staging, err := os.MkdirTemp(temp, "reference-upload-*")
	if err != nil {
		return nil, err
	}
	defer os.RemoveAll(staging)
	links := make(map[string]string, len(ids))
	for index, id := range ids {
		if err := ctx.Err(); err != nil {
			return nil, err
		}
		if _, exists := links[id]; exists {
			continue
		}
		path := filepath.Join(staging, strconv.Itoa(index))
		if err = copyOwned(id, path); err != nil {
			return nil, fmt.Errorf("参考素材 %d 读取失败：%w", index+1, err)
		}
		link, err := Upload(ctx, config, path)
		if err != nil {
			return nil, fmt.Errorf("参考素材 %d 上传失败：%w", index+1, err)
		}
		links[id] = link
	}
	return links, nil
}

func CheckWorkspace(ctx context.Context, dir string) error {
	config, err := Load(dir)
	if err != nil {
		return err
	}
	temp := filepath.Join(dir, "cache", "tmp")
	if err := os.MkdirAll(temp, 0700); err != nil {
		return errors.New("无法创建存储测试文件，请检查本地磁盘")
	}
	return Check(ctx, config, temp)
}
